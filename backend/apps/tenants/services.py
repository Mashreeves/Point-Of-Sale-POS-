"""
Tenants domain services: business profile updates, branch & register management,
settings updates, and atomic sequence number allocation.
"""
from __future__ import annotations

from typing import Any, Optional

from django.db import IntegrityError, transaction
from django.utils import timezone

from backend.apps.accounts.audit import record_audit_event
from backend.apps.tenants.models import (
    ALL_OPTIONAL_MODULES,
    Branch,
    BusinessSettings,
    Register,
    SequenceCounter,
    Tenant,
    default_modules_for_business_type,
)
from backend.apps.tenants.selectors import get_current_tenant, get_effective_business_settings
from backend.common.exceptions import ConflictDomainError, DomainError


@transaction.atomic
def update_tenant_profile(*, actor_id: int, updates: dict[str, Any]) -> Tenant:
    tenant = get_current_tenant()
    before = {
        "name": tenant.name,
        "legal_name": tenant.legal_name,
        "business_type": tenant.business_type,
        "enabled_modules": tenant.enabled_modules,
        "currency_code": tenant.currency_code,
        "cash_rounding_step": str(tenant.cash_rounding_step),
        "kra_pin": tenant.kra_pin,
        "phone": tenant.phone,
        "email": tenant.email,
        "address": tenant.address,
        "receipt_footer": tenant.receipt_footer,
    }

    editable_fields = (
        "name",
        "legal_name",
        "business_type",
        "currency_code",
        "cash_rounding_step",
        "kra_pin",
        "phone",
        "email",
        "address",
        "default_timezone",
        "receipt_footer",
    )
    for field in editable_fields:
        if field in updates:
            setattr(tenant, field, updates[field])

    if "business_type" in updates and "enabled_modules" not in updates:
        tenant.enabled_modules = default_modules_for_business_type(tenant.business_type)
    elif "enabled_modules" in updates and isinstance(updates["enabled_modules"], dict):
        merged = tenant.resolve_modules()
        for mod in ALL_OPTIONAL_MODULES:
            if mod in updates["enabled_modules"]:
                merged[mod] = bool(updates["enabled_modules"][mod])
        tenant.enabled_modules = merged

    tenant.save()
    after = {
        "name": tenant.name,
        "legal_name": tenant.legal_name,
        "business_type": tenant.business_type,
        "enabled_modules": tenant.enabled_modules,
        "currency_code": tenant.currency_code,
        "cash_rounding_step": str(tenant.cash_rounding_step),
        "kra_pin": tenant.kra_pin,
        "phone": tenant.phone,
        "email": tenant.email,
        "address": tenant.address,
        "receipt_footer": tenant.receipt_footer,
    }
    record_audit_event(
        tenant_id=tenant.id,
        actor_id=actor_id,
        action="TENANT_PROFILE_UPDATED",
        entity_type="Tenant",
        entity_id=str(tenant.public_id),
        before_state=before,
        after_state=after,
    )
    return tenant


@transaction.atomic
def update_business_settings(
    *,
    actor_id: int,
    updates: dict[str, Any],
    branch: Optional[Branch] = None,
) -> BusinessSettings:
    settings_obj = get_effective_business_settings(branch=branch)
    if branch is not None and settings_obj.branch_id != branch.id:
        settings_obj = BusinessSettings.objects.create(
            tenant=get_current_tenant(),
            branch=branch,
            vat_enabled=settings_obj.vat_enabled,
            tax_inclusive_pricing=settings_obj.tax_inclusive_pricing,
            default_vat_rate=settings_obj.default_vat_rate,
            allow_negative_stock_online=settings_obj.allow_negative_stock_online,
            inactivity_lock_seconds=settings_obj.inactivity_lock_seconds,
            max_cashier_discount_pct=settings_obj.max_cashier_discount_pct,
            loyalty_enabled=settings_obj.loyalty_enabled,
            loyalty_earn_per_amount=settings_obj.loyalty_earn_per_amount,
            loyalty_point_value=settings_obj.loyalty_point_value,
            low_stock_default_threshold=settings_obj.low_stock_default_threshold,
        )

    before = settings_obj.to_snapshot()
    editable = (
        "vat_enabled",
        "tax_inclusive_pricing",
        "default_vat_rate",
        "allow_negative_stock_online",
        "inactivity_lock_seconds",
        "max_cashier_discount_pct",
        "loyalty_enabled",
        "loyalty_earn_per_amount",
        "loyalty_point_value",
        "low_stock_default_threshold",
    )
    for field in editable:
        if field in updates:
            setattr(settings_obj, field, updates[field])
    settings_obj.save()

    record_audit_event(
        tenant_id=settings_obj.tenant_id,
        branch_id=branch.id if branch else None,
        actor_id=actor_id,
        action="BUSINESS_SETTINGS_UPDATED",
        entity_type="BusinessSettings",
        entity_id=str(settings_obj.public_id),
        before_state=before,
        after_state=settings_obj.to_snapshot(),
    )
    return settings_obj


@transaction.atomic
def create_branch(*, actor_id: int, data: dict[str, Any]) -> Branch:
    tenant = get_current_tenant()
    code = str(data["code"]).strip().upper()
    if Branch.objects.filter(code=code).exists():
        raise ConflictDomainError(
            f"A branch with code '{code}' already exists in your business.",
            how_to_fix="Choose a unique short code such as 'NKR-02' or 'WEST'.",
        )
    is_main = bool(data.get("is_main", False))
    if is_main:
        Branch.objects.filter(is_main=True).update(is_main=False)

    branch = Branch.objects.create(
        tenant=tenant,
        code=code,
        name=data["name"].strip(),
        address=data.get("address", "").strip(),
        phone=data.get("phone", "").strip(),
        email=data.get("email", "").strip(),
        timezone=data.get("timezone", tenant.default_timezone),
        enabled_modules_override=data.get("enabled_modules_override"),
        receipt_header=data.get("receipt_header", "").strip(),
        receipt_footer=data.get("receipt_footer", "").strip(),
        etims_bhf_id=data.get("etims_bhf_id", "").strip(),
        is_main=is_main,
        is_active=True,
    )
    # Create a default Till 01 register for immediate branch readiness.
    Register.objects.create(
        tenant=tenant,
        branch=branch,
        code="TILL-01",
        name="Till 01 - Main Counter",
        receipt_prefix=code[:6],
    )
    record_audit_event(
        tenant_id=tenant.id,
        branch_id=branch.id,
        actor_id=actor_id,
        action="BRANCH_CREATED",
        entity_type="Branch",
        entity_id=str(branch.public_id),
        after_state={"code": branch.code, "name": branch.name},
    )
    return branch


@transaction.atomic
def update_branch(*, actor_id: int, branch: Branch, updates: dict[str, Any]) -> Branch:
    before = {"code": branch.code, "name": branch.name, "is_active": branch.is_active}
    if "is_active" in updates and not updates["is_active"]:
        active_other = Branch.objects.filter(is_active=True).exclude(pk=branch.pk).exists()
        if not active_other:
            raise DomainError(
                "You cannot deactivate your only active branch.",
                code="LAST_ACTIVE_BRANCH",
                how_to_fix="Create or activate another branch first.",
            )

    for field in (
        "name",
        "address",
        "phone",
        "email",
        "timezone",
        "enabled_modules_override",
        "receipt_header",
        "receipt_footer",
        "etims_bhf_id",
        "is_active",
    ):
        if field in updates:
            setattr(branch, field, updates[field])
    branch.save()

    record_audit_event(
        tenant_id=branch.tenant_id,
        branch_id=branch.id,
        actor_id=actor_id,
        action="BRANCH_UPDATED",
        entity_type="Branch",
        entity_id=str(branch.public_id),
        before_state=before,
        after_state={"code": branch.code, "name": branch.name, "is_active": branch.is_active},
    )
    return branch


@transaction.atomic
def create_register(*, actor_id: int, branch: Branch, data: dict[str, Any]) -> Register:
    code = str(data["code"]).strip().upper()
    try:
        register = Register.objects.create(
            tenant_id=branch.tenant_id,
            branch=branch,
            code=code,
            name=data["name"].strip(),
            receipt_prefix=data.get("receipt_prefix", code[:8]).strip().upper() or "RCP",
            allow_offline_sales=bool(data.get("allow_offline_sales", True)),
            is_active=True,
        )
    except IntegrityError as exc:
        raise ConflictDomainError(
            f"Register code '{code}' is already used at {branch.name}.",
            how_to_fix="Use a distinct register code like TILL-02.",
        ) from exc

    record_audit_event(
        tenant_id=branch.tenant_id,
        branch_id=branch.id,
        actor_id=actor_id,
        action="REGISTER_CREATED",
        entity_type="Register",
        entity_id=str(register.public_id),
        after_state={"code": register.code, "name": register.name, "branch": branch.code},
    )
    return register


@transaction.atomic
def update_register(*, actor_id: int, register: Register, updates: dict[str, Any]) -> Register:
    before = {
        "name": register.name,
        "receipt_prefix": register.receipt_prefix,
        "allow_offline_sales": register.allow_offline_sales,
        "is_active": register.is_active,
    }
    for field in ("name", "receipt_prefix", "allow_offline_sales", "is_active"):
        if field in updates:
            setattr(register, field, updates[field])
    register.save()

    record_audit_event(
        tenant_id=register.tenant_id,
        branch_id=register.branch_id,
        actor_id=actor_id,
        action="REGISTER_UPDATED",
        entity_type="Register",
        entity_id=str(register.public_id),
        before_state=before,
        after_state={
            "name": register.name,
            "receipt_prefix": register.receipt_prefix,
            "allow_offline_sales": register.allow_offline_sales,
            "is_active": register.is_active,
        },
    )
    return register


@transaction.atomic
def allocate_next_sequence(
    *,
    branch: Branch,
    sequence_type: str,
    register: Optional[Register] = None,
    fiscal_year: Optional[int] = None,
) -> tuple[int, str]:
    """
    Atomically allocate the next monotonic sequence integer and formatted document code.
    Uses `SELECT ... FOR UPDATE` on `SequenceCounter` inside the caller's transaction.
    """
    year = fiscal_year or timezone.now().year
    counter = (
        SequenceCounter.objects.select_for_update()
        .filter(
            branch=branch,
            register=register,
            sequence_type=sequence_type,
            fiscal_year=year,
        )
        .first()
    )
    if counter is None:
        try:
            with transaction.atomic():
                counter = SequenceCounter.objects.create(
                    tenant_id=branch.tenant_id,
                    branch=branch,
                    register=register,
                    sequence_type=sequence_type,
                    fiscal_year=year,
                    current_value=0,
                )
        except IntegrityError:
            pass
        counter = SequenceCounter.objects.select_for_update().get(
            branch=branch,
            register=register,
            sequence_type=sequence_type,
            fiscal_year=year,
        )

    counter.current_value += 1
    counter.save(update_fields=["current_value", "updated_at"])

    prefix = register.receipt_prefix if register else f"{branch.code}-{sequence_type}"
    formatted = f"{prefix}-{year}-{counter.current_value:06d}"
    return counter.current_value, formatted
