"""DRF serializers for Tenant profile, BusinessSettings, Branches, and Registers."""
from rest_framework import serializers

from backend.apps.tenants.models import Branch, BusinessSettings, BusinessType, Register, Tenant


class TenantProfileSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    business_type = serializers.ChoiceField(choices=BusinessType.choices)
    resolved_modules = serializers.SerializerMethodField()

    class Meta:
        model = Tenant
        fields = [
            "id",
            "name",
            "legal_name",
            "slug",
            "business_type",
            "enabled_modules",
            "resolved_modules",
            "currency_code",
            "cash_rounding_step",
            "kra_pin",
            "phone",
            "email",
            "address",
            "default_timezone",
            "receipt_footer",
        ]
        read_only_fields = ["id", "slug", "resolved_modules"]

    def get_resolved_modules(self, obj: Tenant) -> dict[str, bool]:
        return obj.resolve_modules()


class BusinessSettingsSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    branch_id = serializers.UUIDField(source="branch.public_id", read_only=True, allow_null=True)

    class Meta:
        model = BusinessSettings
        fields = [
            "id",
            "branch_id",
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
        ]
        read_only_fields = ["id", "branch_id"]


class BranchSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    resolved_modules = serializers.SerializerMethodField()

    class Meta:
        model = Branch
        fields = [
            "id",
            "code",
            "name",
            "address",
            "phone",
            "email",
            "timezone",
            "enabled_modules_override",
            "resolved_modules",
            "receipt_header",
            "receipt_footer",
            "etims_bhf_id",
            "is_main",
            "is_active",
        ]
        read_only_fields = ["id", "resolved_modules"]

    def get_resolved_modules(self, obj: Branch) -> dict[str, bool]:
        return obj.tenant.resolve_modules(branch=obj)


class RegisterSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    branch_id = serializers.UUIDField(write_only=True, required=False)
    branch_public_id = serializers.UUIDField(source="branch.public_id", read_only=True)
    branch_name = serializers.CharField(source="branch.name", read_only=True)

    class Meta:
        model = Register
        fields = [
            "id",
            "branch_id",
            "branch_public_id",
            "branch_name",
            "code",
            "name",
            "receipt_prefix",
            "allow_offline_sales",
            "is_active",
        ]
        read_only_fields = ["id", "branch_public_id", "branch_name"]
