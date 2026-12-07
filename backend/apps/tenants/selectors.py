"""Read-only tenant, branch, register, and settings selectors."""
from __future__ import annotations

from typing import Optional
from uuid import UUID

from django.db.models import QuerySet

from backend.apps.tenants.models import Branch, BusinessSettings, Register, Tenant
from backend.common.context import get_current_tenant_id
from backend.common.exceptions import ResourceNotFoundDomainError


def get_current_tenant() -> Tenant:
    tenant_id = get_current_tenant_id()
    if tenant_id is None:
        raise ResourceNotFoundDomainError("No active business context found.")
    try:
        return Tenant.objects.get(pk=tenant_id, is_active=True)
    except Tenant.DoesNotExist as exc:
        raise ResourceNotFoundDomainError("Active business could not be found.") from exc


def get_effective_business_settings(*, branch: Optional[Branch] = None) -> BusinessSettings:
    if branch is not None:
        override = BusinessSettings.objects.select_related("branch", "tenant").filter(branch=branch).first()
        if override is not None:
            return override
    base = BusinessSettings.objects.select_related("tenant").filter(branch__isnull=True).first()
    if base is not None:
        return base
    tenant = get_current_tenant()
    return BusinessSettings.objects.create(tenant=tenant, branch=None)


def list_branches_for_user(user: object, *, include_inactive: bool = False) -> QuerySet[Branch]:
    qs = Branch.objects.select_related("tenant").all()
    if not include_inactive:
        qs = qs.filter(is_active=True)
    if getattr(user, "all_branches", False):
        return qs
    assigned_ids = getattr(user, "branch_assignments").values_list("branch_id", flat=True)
    return qs.filter(id__in=assigned_ids)


def get_branch_by_public_id(public_id: UUID | str) -> Branch:
    try:
        return Branch.objects.select_related("tenant").get(public_id=public_id)
    except Branch.DoesNotExist as exc:
        raise ResourceNotFoundDomainError(
            "Branch not found in your business.",
            how_to_fix="Refresh your branch list and select a valid branch.",
        ) from exc


def list_registers(*, branch_public_id: Optional[str] = None, include_inactive: bool = False) -> QuerySet[Register]:
    qs = Register.objects.select_related("branch", "tenant").all()
    if not include_inactive:
        qs = qs.filter(is_active=True)
    if branch_public_id:
        qs = qs.filter(branch__public_id=branch_public_id)
    return qs


def get_register_by_public_id(public_id: UUID | str) -> Register:
    try:
        return Register.objects.select_related("branch", "tenant").get(public_id=public_id)
    except Register.DoesNotExist as exc:
        raise ResourceNotFoundDomainError(
            "Register not found in your business.",
            how_to_fix="Select an active till register from your branch settings.",
        ) from exc
