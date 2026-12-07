"""
Tamper-evident hash-chained AuditLog service.
Serializes per-tenant hash chain links safely inside DB transactions.
"""
from __future__ import annotations

import hashlib
import json
from typing import Any, Optional

from django.db import transaction
from django.utils import timezone

from backend.apps.accounts.models import AuditLog
from backend.apps.tenants.models import Tenant
from backend.common.context import get_context

GENESIS_HASH = "0" * 64


def _compute_audit_hash(
    *,
    prev_hash: str,
    tenant_id: int,
    branch_id: Optional[int],
    actor_id: Optional[int],
    approver_id: Optional[int],
    action: str,
    entity_type: str,
    entity_id: str,
    before_state: dict[str, Any],
    after_state: dict[str, Any],
    reason: str,
    timestamp_iso: str,
) -> str:
    canonical = json.dumps(
        {
            "prev_hash": prev_hash,
            "tenant_id": tenant_id,
            "branch_id": branch_id,
            "actor_id": actor_id,
            "approver_id": approver_id,
            "action": action,
            "entity_type": entity_type,
            "entity_id": str(entity_id),
            "before_state": before_state,
            "after_state": after_state,
            "reason": reason,
            "created_at": timestamp_iso,
        },
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


@transaction.atomic
def record_audit_event(
    *,
    tenant_id: Optional[int] = None,
    branch_id: Optional[int] = None,
    actor_id: Optional[int] = None,
    approver_id: Optional[int] = None,
    device_id: Optional[int] = None,
    action: str,
    entity_type: str,
    entity_id: str | int,
    before_state: Optional[dict[str, Any]] = None,
    after_state: Optional[dict[str, Any]] = None,
    reason: str = "",
) -> AuditLog:
    ctx = get_context()
    resolved_tenant_id = tenant_id if tenant_id is not None else ctx.tenant_id
    if resolved_tenant_id is None:
        raise ValueError("AuditLog requires a resolved tenant_id.")

    # Serialize chain head per tenant so concurrent requests never fork the hash chain.
    Tenant.objects.select_for_update().filter(pk=resolved_tenant_id).values_list("id", flat=True).first()

    last_entry = (
        AuditLog.unscoped_objects.filter(tenant_id=resolved_tenant_id)
        .order_by("-id")
        .only("id", "entry_hash")
        .first()
    )
    prev_hash = last_entry.entry_hash if last_entry is not None else GENESIS_HASH

    resolved_branch_id = branch_id if branch_id is not None else ctx.branch_id
    resolved_actor_id = actor_id if actor_id is not None else ctx.user_id
    resolved_device_id = device_id if device_id is not None else ctx.device_id
    before_clean = before_state or {}
    after_clean = after_state or {}
    now = timezone.now()
    ts_iso = now.isoformat()

    entry_hash = _compute_audit_hash(
        prev_hash=prev_hash,
        tenant_id=resolved_tenant_id,
        branch_id=resolved_branch_id,
        actor_id=resolved_actor_id,
        approver_id=approver_id,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        before_state=before_clean,
        after_state=after_clean,
        reason=reason,
        timestamp_iso=ts_iso,
    )

    entry = AuditLog(
        tenant_id=resolved_tenant_id,
        branch_id=resolved_branch_id,
        actor_id=resolved_actor_id,
        approver_id=approver_id,
        device_id=resolved_device_id,
        ip_address=ctx.ip_address or "",
        request_id=ctx.request_id or "",
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        before_state=before_clean,
        after_state=after_clean,
        reason=reason,
        prev_hash=prev_hash,
        entry_hash=entry_hash,
        created_at=now,
    )
    entry.save()
    return entry


def verify_tenant_audit_chain(tenant_id: int) -> tuple[bool, Optional[int]]:
    """
    Verify integrity of every AuditLog row for a tenant from genesis to head.
    Returns `(True, None)` if intact, or `(False, broken_audit_id)` if tampered.
    """
    expected_prev = GENESIS_HASH
    entries = AuditLog.unscoped_objects.filter(tenant_id=tenant_id).order_by("id").iterator()
    for entry in entries:
        if entry.prev_hash != expected_prev:
            return False, entry.id
        recomputed = _compute_audit_hash(
            prev_hash=entry.prev_hash,
            tenant_id=entry.tenant_id,
            branch_id=entry.branch_id,
            actor_id=entry.actor_id,
            approver_id=entry.approver_id,
            action=entry.action,
            entity_type=entry.entity_type,
            entity_id=entry.entity_id,
            before_state=entry.before_state,
            after_state=entry.after_state,
            reason=entry.reason,
            timestamp_iso=entry.created_at.isoformat(),
        )
        if recomputed != entry.entry_hash:
            return False, entry.id
        expected_prev = entry.entry_hash
    return True, None
