"""
Multi-business (Tenant), multi-branch, register/till, settings, and atomic sequence counters.
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any, Optional

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from backend.common.models import BranchScopedModel, PublicUUIDModel, TenantScopedModel, TimeStampedModel


class BusinessType(models.TextChoices):
    RETAIL = "RETAIL", "Retail / Supermarket / Hardware / Wholesale"
    PHARMACY = "PHARMACY", "Pharmacy / Chemist / Agrovet"
    HOSPITALITY = "HOSPITALITY", "Restaurant / Bar / Cafe"
    SERVICES = "SERVICES", "Salon / Spa / Services"
    AGENCY = "AGENCY", "Mobile Money / Airtime / Agency Shop"


ALL_OPTIONAL_MODULES = ("hospitality", "pharmacy", "services", "agency")


def default_modules_for_business_type(business_type: str) -> dict[str, bool]:
    base = {mod: False for mod in ALL_OPTIONAL_MODULES}
    mapping = {
        BusinessType.PHARMACY: "pharmacy",
        BusinessType.HOSPITALITY: "hospitality",
        BusinessType.SERVICES: "services",
        BusinessType.AGENCY: "agency",
    }
    target = mapping.get(business_type)  # type: ignore[arg-type]
    if target:
        base[target] = True
    return base


class Tenant(PublicUUIDModel, TimeStampedModel):
    """A legal business entity subscribing to or running on the Till platform."""

    name = models.CharField(max_length=160)
    legal_name = models.CharField(max_length=200, blank=True, default="")
    slug = models.SlugField(max_length=80, unique=True, db_index=True)
    business_type = models.CharField(
        max_length=24,
        choices=BusinessType.choices,
        default=BusinessType.RETAIL,
        db_index=True,
    )
    enabled_modules = models.JSONField(default=dict, blank=True)
    currency_code = models.CharField(max_length=3, default="KES")
    cash_rounding_step = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        default=Decimal("0.01"),
        validators=[MinValueValidator(Decimal("0.01")), MaxValueValidator(Decimal("100.00"))],
    )
    kra_pin = models.CharField(max_length=32, blank=True, default="")
    phone = models.CharField(max_length=32, blank=True, default="")
    email = models.EmailField(blank=True, default="")
    address = models.CharField(max_length=255, blank=True, default="")
    default_timezone = models.CharField(max_length=64, default="Africa/Nairobi")
    receipt_footer = models.CharField(max_length=255, blank=True, default="Thank you. Karibu tena.")
    is_active = models.BooleanField(default=True, db_index=True)

    class Meta:
        db_table = "tenants_tenant"
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.name} ({self.slug})"

    def resolve_modules(self, branch: Optional["Branch"] = None) -> dict[str, bool]:
        resolved = default_modules_for_business_type(self.business_type)
        if isinstance(self.enabled_modules, dict):
            for key in ALL_OPTIONAL_MODULES:
                if key in self.enabled_modules:
                    resolved[key] = bool(self.enabled_modules[key])
        if branch and isinstance(branch.enabled_modules_override, dict):
            for key in ALL_OPTIONAL_MODULES:
                if key in branch.enabled_modules_override:
                    resolved[key] = bool(branch.enabled_modules_override[key])
        return resolved


class Branch(TenantScopedModel):
    """Physical shop, pharmacy outlet, restaurant site, or warehouse belonging to a Tenant."""

    code = models.CharField(max_length=24)
    name = models.CharField(max_length=160)
    address = models.CharField(max_length=255, blank=True, default="")
    phone = models.CharField(max_length=32, blank=True, default="")
    email = models.EmailField(blank=True, default="")
    timezone = models.CharField(max_length=64, default="Africa/Nairobi")
    enabled_modules_override = models.JSONField(null=True, blank=True)
    receipt_header = models.CharField(max_length=255, blank=True, default="")
    receipt_footer = models.CharField(max_length=255, blank=True, default="")
    etims_bhf_id = models.CharField(max_length=16, blank=True, default="")
    is_main = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True, db_index=True)

    class Meta:
        db_table = "tenants_branch"
        ordering = ["-is_main", "name"]
        constraints = [
            models.UniqueConstraint(fields=["tenant", "code"], name="ux_branch_tenant_code"),
        ]

    def __str__(self) -> str:
        return f"{self.name} [{self.code}]"


class Register(BranchScopedModel):
    """A logical till / checkout lane at a physical Branch."""

    code = models.CharField(max_length=24)
    name = models.CharField(max_length=120)
    receipt_prefix = models.CharField(max_length=16, default="RCP")
    allow_offline_sales = models.BooleanField(default=True)
    is_active = models.BooleanField(default=True, db_index=True)

    class Meta:
        db_table = "tenants_register"
        ordering = ["code"]
        constraints = [
            models.UniqueConstraint(fields=["tenant", "branch", "code"], name="ux_register_branch_code"),
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.code})"


class SequenceCounter(BranchScopedModel):
    """
    Atomic document number generator locked via `SELECT ... FOR UPDATE` inside
    sale/invoice/Z-report transactions so receipt numbers never collide or skip silently.
    """

    class SequenceType(models.TextChoices):
        RECEIPT = "RECEIPT", "Sale Receipt"
        INVOICE = "INVOICE", "Tax Invoice"
        PURCHASE_ORDER = "PO", "Purchase Order"
        GOODS_RECEIPT = "GRN", "Goods Received Note"
        Z_REPORT = "ZREPORT", "Z-Report"
        SALE_RETURN = "RETURN", "Credit Note / Return"

    register = models.ForeignKey(
        Register,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="sequence_counters",
    )
    sequence_type = models.CharField(max_length=16, choices=SequenceType.choices)
    fiscal_year = models.PositiveSmallIntegerField(default=2026)
    current_value = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "tenants_sequencecounter"
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "branch", "register", "sequence_type", "fiscal_year"],
                name="ux_seq_counter_scope",
            ),
        ]


class BusinessSettings(TenantScopedModel):
    """
    Operational rules per Tenant (when `branch` is NULL) or overridden per Branch.
    """

    branch = models.ForeignKey(
        Branch,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="settings_overrides",
    )
    vat_enabled = models.BooleanField(default=False)
    tax_inclusive_pricing = models.BooleanField(default=True)
    default_vat_rate = models.DecimalField(
        max_digits=6,
        decimal_places=3,
        default=Decimal("16.000"),
        validators=[MinValueValidator(Decimal("0.000")), MaxValueValidator(Decimal("100.000"))],
    )
    allow_negative_stock_online = models.BooleanField(default=False)
    inactivity_lock_seconds = models.PositiveIntegerField(
        default=300,
        validators=[MinValueValidator(30), MaxValueValidator(7200)],
    )
    max_cashier_discount_pct = models.DecimalField(
        max_digits=6,
        decimal_places=3,
        default=Decimal("5.000"),
        validators=[MinValueValidator(Decimal("0.000")), MaxValueValidator(Decimal("100.000"))],
    )
    loyalty_enabled = models.BooleanField(default=False)
    loyalty_earn_per_amount = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        default=Decimal("100.00"),
    )
    loyalty_point_value = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        default=Decimal("1.00"),
    )
    low_stock_default_threshold = models.DecimalField(
        max_digits=14,
        decimal_places=4,
        default=Decimal("5.0000"),
    )
    extra_config = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "tenants_businesssettings"
        constraints = [
            models.UniqueConstraint(fields=["tenant", "branch"], name="ux_settings_tenant_branch"),
        ]

    def to_snapshot(self) -> dict[str, Any]:
        return {
            "vat_enabled": self.vat_enabled,
            "tax_inclusive_pricing": self.tax_inclusive_pricing,
            "default_vat_rate": str(self.default_vat_rate),
            "allow_negative_stock_online": self.allow_negative_stock_online,
            "inactivity_lock_seconds": self.inactivity_lock_seconds,
            "max_cashier_discount_pct": str(self.max_cashier_discount_pct),
            "loyalty_enabled": self.loyalty_enabled,
            "loyalty_earn_per_amount": str(self.loyalty_earn_per_amount),
            "loyalty_point_value": str(self.loyalty_point_value),
            "low_stock_default_threshold": str(self.low_stock_default_threshold),
        }
