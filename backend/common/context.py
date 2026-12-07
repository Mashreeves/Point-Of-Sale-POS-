"""
Request- and job-scoped execution context using Python `contextvars`.
Guarantees thread-safe and async-safe tenant/branch/actor isolation.
"""
from __future__ import annotations

import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, replace
from typing import Iterator, Optional


@dataclass(frozen=True)
class ExecutionContext:
    request_id: str = ""
    tenant_id: Optional[int] = None
    branch_id: Optional[int] = None
    register_id: Optional[int] = None
    user_id: Optional[int] = None
    device_id: Optional[int] = None
    ip_address: Optional[str] = None
    bypass_tenant_scope: bool = False


_CTX: ContextVar[ExecutionContext] = ContextVar("till_execution_context", default=ExecutionContext())


def get_context() -> ExecutionContext:
    return _CTX.get()


def set_context(**kwargs: object) -> ExecutionContext:
    current = _CTX.get()
    updated = replace(current, **kwargs)  # type: ignore[arg-type]
    _CTX.set(updated)
    return updated


def reset_context() -> None:
    _CTX.set(ExecutionContext())


def get_current_tenant_id() -> Optional[int]:
    return _CTX.get().tenant_id


def get_current_branch_id() -> Optional[int]:
    return _CTX.get().branch_id


def get_current_request_id() -> str:
    ctx = _CTX.get()
    return ctx.request_id or f"req_{uuid.uuid4().hex[:12]}"


def is_tenant_scope_bypassed() -> bool:
    return _CTX.get().bypass_tenant_scope


@contextmanager
def tenant_context(
    tenant_id: Optional[int],
    branch_id: Optional[int] = None,
    *,
    register_id: Optional[int] = None,
    user_id: Optional[int] = None,
    device_id: Optional[int] = None,
    ip_address: Optional[str] = None,
) -> Iterator[ExecutionContext]:
    """Bind an explicit tenant/branch context for services, tests, or cron workers."""
    prev = _CTX.get()
    next_ctx = ExecutionContext(
        request_id=prev.request_id or f"job_{uuid.uuid4().hex[:12]}",
        tenant_id=tenant_id,
        branch_id=branch_id,
        register_id=register_id,
        user_id=user_id,
        device_id=device_id,
        ip_address=ip_address or prev.ip_address,
        bypass_tenant_scope=False,
    )
    token = _CTX.set(next_ctx)
    try:
        yield next_ctx
    finally:
        _CTX.reset(token)


@contextmanager
def unscoped_context() -> Iterator[ExecutionContext]:
    """
    Explicitly opt out of automatic tenant filtering (e.g., login lookup before
    tenant is bound, platform superadmin provisioning, or cron tenant iteration).
    """
    prev = _CTX.get()
    token = _CTX.set(replace(prev, bypass_tenant_scope=True))
    try:
        yield _CTX.get()
    finally:
        _CTX.reset(token)
