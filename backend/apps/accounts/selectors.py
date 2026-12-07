"""
Read-only accounts selectors with `select_related` / `prefetch_related` to prevent N+1 queries.
"""
from __future__ import annotations

from typing import Optional
from uuid import UUID

from django.db.models import Prefetch, QuerySet

from backend.apps.accounts.models import (
    AuditLog,
    Permission,
    RegisteredDevice,
    Role,
    RolePermission,
    User,
    UserBranchAssignment,
)
from backend.common.context import get_current_tenant_id
from backend.common.exceptions import ResourceNotFoundDomainError


def list_permissions() -> QuerySet[Permission]:
    return Permission.objects.all().order_by("module", "code")


def list_roles_for_current_tenant() -> QuerySet[Role]:
    return Role.objects.prefetch_related(
        Prefetch(
            "role_permissions",
            queryset=RolePermission.objects.select_related("permission"),
        )
    ).order_by("name")


def get_role_by_public_id(public_id: UUID | str) -> Role:
    try:
        return Role.objects.prefetch_related("role_permissions__permission").get(public_id=public_id)
    except Role.DoesNotExist as exc:
        raise ResourceNotFoundDomainError("Role not found in your business.") from exc


def list_users_for_current_tenant() -> QuerySet[User]:
    tenant_id = get_current_tenant_id()
    if tenant_id is None:
        raise ResourceNotFoundDomainError("No active business context.")
    return (
        User.objects.filter(tenant_id=tenant_id)
        .select_related("primary_role", "tenant")
        .prefetch_related(
            Prefetch(
                "branch_assignments",
                queryset=UserBranchAssignment.unscoped_objects.filter(tenant_id=tenant_id).select_related(
                    "branch", "role_override"
                ),
            )
        )
        .order_by("full_name", "username")
    )


def get_user_in_current_tenant(public_id: UUID | str) -> User:
    tenant_id = get_current_tenant_id()
    if tenant_id is None:
        raise ResourceNotFoundDomainError("No active business context.")
    try:
        return (
            User.objects.select_related("primary_role", "tenant")
            .prefetch_related("branch_assignments__branch")
            .get(tenant_id=tenant_id, public_id=public_id)
        )
    except User.DoesNotExist as exc:
        raise ResourceNotFoundDomainError("Staff user not found in your business.") from exc


def list_registered_devices(*, branch_public_id: Optional[str] = None) -> QuerySet[RegisteredDevice]:
    qs = RegisteredDevice.objects.select_related("branch", "register", "enrolled_by", "revoked_by").all()
    if branch_public_id:
        qs = qs.filter(branch__public_id=branch_public_id)
    return qs


def get_device_by_public_id(public_id: UUID | str) -> RegisteredDevice:
    try:
        return RegisteredDevice.objects.select_related("branch", "register").get(public_id=public_id)
    except RegisteredDevice.DoesNotExist as exc:
        raise ResourceNotFoundDomainError("Registered device not found in your business.") from exc


def list_audit_logs(
    *,
    action: Optional[str] = None,
    entity_type: Optional[str] = None,
    actor_public_id: Optional[str] = None,
    branch_public_id: Optional[str] = None,
) -> QuerySet[AuditLog]:
    qs = AuditLog.objects.select_related("actor", "approver", "branch", "device").all()
    if action:
        qs = qs.filter(action=action)
    if entity_type:
        qs = qs.filter(entity_type=entity_type)
    if actor_public_id:
        qs = qs.filter(actor__public_id=actor_public_id)
    if branch_public_id:
        qs = qs.filter(branch__public_id=branch_public_id)
    return qs
