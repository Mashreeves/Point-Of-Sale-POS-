"""
Database-backed background job dispatcher using MySQL 8 `SELECT ... FOR UPDATE SKIP LOCKED`.
Zero Redis/Celery dependencies — compatible with both VPS and cPanel cron.
"""
from __future__ import annotations

import logging
import time
from datetime import timedelta
from typing import Any, Callable, Optional

from django.db import connection, transaction
from django.utils import timezone

from backend.common.context import tenant_context, unscoped_context
from backend.common.models import BackgroundJob

logger = logging.getLogger(__name__)

JobHandler = Callable[[dict[str, Any]], None]
_HANDLERS: dict[str, JobHandler] = {}


def register_job_handler(task_name: str) -> Callable[[JobHandler], JobHandler]:
    def decorator(fn: JobHandler) -> JobHandler:
        _HANDLERS[task_name] = fn
        return fn

    return decorator


def enqueue_job(
    task_name: str,
    payload: dict[str, Any],
    *,
    tenant_id: Optional[int] = None,
    queue: str = "default",
    priority: int = 0,
    delay_seconds: int = 0,
    idempotency_key: Optional[str] = None,
) -> BackgroundJob:
    run_after = timezone.now() + timedelta(seconds=max(0, delay_seconds))
    if idempotency_key:
        existing = BackgroundJob.objects.filter(idempotency_key=idempotency_key).first()
        if existing:
            return existing
    return BackgroundJob.objects.create(
        tenant_id=tenant_id,
        queue=queue,
        task_name=task_name,
        payload=payload,
        priority=priority,
        run_after=run_after,
        idempotency_key=idempotency_key,
    )


def drain_pending_jobs(*, queue: str = "default", batch_size: int = 20, max_runtime_seconds: int = 55) -> int:
    deadline = time.monotonic() + max_runtime_seconds
    processed = 0

    while time.monotonic() < deadline:
        with transaction.atomic():
            now = timezone.now()
            qs = BackgroundJob.objects.filter(
                queue=queue,
                status=BackgroundJob.Status.PENDING,
                run_after__lte=now,
            )
            if connection.features.has_select_for_update_skip_locked:
                qs = qs.select_for_update(skip_locked=True)
            elif connection.features.has_select_for_update:
                qs = qs.select_for_update()
            job = qs.order_by("-priority", "run_after", "id").first()
            if job is None:
                break
            job.status = BackgroundJob.Status.RUNNING
            job.locked_at = now
            job.attempts += 1
            job.save(update_fields=["status", "locked_at", "attempts", "updated_at"])

        handler = _HANDLERS.get(job.task_name)
        try:
            if handler is None:
                raise LookupError(f"No job handler registered for '{job.task_name}'.")
            ctx_mgr = tenant_context(job.tenant_id) if job.tenant_id else unscoped_context()
            with ctx_mgr:
                handler(job.payload)
            job.status = BackgroundJob.Status.COMPLETED
            job.completed_at = timezone.now()
            job.last_error = ""
            job.save(update_fields=["status", "completed_at", "last_error", "updated_at"])
            processed += 1
        except Exception as exc:
            logger.exception("Background job %s (%s) failed on attempt %s", job.public_id, job.task_name, job.attempts)
            if job.attempts >= job.max_attempts:
                job.status = BackgroundJob.Status.FAILED
            else:
                backoff_sec = min(900, 15 * (2 ** (job.attempts - 1)))
                job.status = BackgroundJob.Status.PENDING
                job.run_after = timezone.now() + timedelta(seconds=backoff_sec)
            job.last_error = str(exc)[:1000]
            job.save(update_fields=["status", "run_after", "last_error", "updated_at"])

        if processed >= batch_size * 10:
            break

    return processed
