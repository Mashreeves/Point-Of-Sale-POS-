"""DRF serializers for authentication, staff users, roles, permissions, devices, and audit logs."""
from __future__ import annotations

from rest_framework import serializers

from backend.apps.accounts.models import AuditLog, Permission, RegisteredDevice, Role, User


class PasswordLoginSerializer(serializers.Serializer):
    business_slug = serializers.CharField(required=False, allow_blank=True, max_length=80)
    username = serializers.CharField(max_length=64)
    password = serializers.CharField(max_length=256, trim_whitespace=False)
    branch_id = serializers.UUIDField(required=False, allow_null=True)


class PinLoginSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=64)
    pin = serializers.RegexField(
        regex=r"^\d{4,6}$",
        error_messages={"invalid": "PIN must be 4 to 6 numeric digits."},
    )


class UnlockSerializer(serializers.Serializer):
    pin = serializers.CharField(max_length=256, trim_whitespace=False)


class SupervisorOverrideRequestSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=64)
    pin = serializers.RegexField(
        regex=r"^\d{4,6}$",
        error_messages={"invalid": "Supervisor PIN must be 4 to 6 numeric digits."},
    )
    capability = serializers.CharField(max_length=80)
    reason = serializers.CharField(max_length=255)


class PermissionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Permission
        fields = ["code", "module", "name", "description", "supports_pin_override"]


class RoleSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    capabilities = serializers.SerializerMethodField()

    class Meta:
        model = Role
        fields = ["id", "code", "name", "description", "is_system_role", "capabilities"]
        read_only_fields = ["id", "code", "is_system_role", "capabilities"]

    def get_capabilities(self, obj: Role) -> list[str]:
        return sorted(rp.permission.code for rp in obj.role_permissions.all())


class RoleWriteSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    description = serializers.CharField(required=False, allow_blank=True, default="", max_length=255)
    capabilities = serializers.ListField(
        child=serializers.CharField(max_length=80),
        allow_empty=False,
    )


class StaffUserSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    role = serializers.CharField(source="primary_role.code", read_only=True, default="")
    role_name = serializers.CharField(source="primary_role.name", read_only=True, default="")
    role_id = serializers.UUIDField(source="primary_role.public_id", read_only=True, allow_null=True)
    has_pin = serializers.BooleanField(read_only=True)
    is_locked = serializers.SerializerMethodField()
    branch_ids = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "full_name",
            "email",
            "phone",
            "role",
            "role_name",
            "role_id",
            "all_branches",
            "branch_ids",
            "max_discount_pct_override",
            "has_pin",
            "is_active",
            "is_locked",
            "last_login_at",
            "created_at",
        ]

    def get_is_locked(self, obj: User) -> bool:
        return obj.is_currently_locked()

    def get_branch_ids(self, obj: User) -> list[str]:
        return [str(ba.branch.public_id) for ba in obj.branch_assignments.all()]


class StaffUserCreateSerializer(serializers.Serializer):
    username = serializers.RegexField(
        regex=r"^[a-zA-Z0-9._-]{2,64}$",
        error_messages={"invalid": "Username must be 2-64 characters using letters, numbers, dots, or hyphens."},
    )
    full_name = serializers.CharField(max_length=140)
    email = serializers.EmailField(required=False, allow_blank=True, default="")
    phone = serializers.CharField(required=False, allow_blank=True, default="", max_length=32)
    role_id = serializers.UUIDField()
    password = serializers.CharField(required=False, allow_blank=True, max_length=256, trim_whitespace=False)
    pin = serializers.RegexField(
        regex=r"^\d{4,6}$",
        required=False,
        allow_blank=True,
        error_messages={"invalid": "PIN must be 4 to 6 numeric digits."},
    )
    all_branches = serializers.BooleanField(required=False, default=False)
    branch_ids = serializers.ListField(child=serializers.UUIDField(), required=False, default=list)
    max_discount_pct_override = serializers.DecimalField(
        max_digits=6, decimal_places=3, required=False, allow_null=True
    )

    def validate(self, attrs: dict[str, object]) -> dict[str, object]:
        if not attrs.get("password") and not attrs.get("pin"):
            raise serializers.ValidationError("Provide at least a password or a 4-6 digit PIN for the user.")
        return attrs


class StaffUserUpdateSerializer(serializers.Serializer):
    full_name = serializers.CharField(required=False, max_length=140)
    email = serializers.EmailField(required=False, allow_blank=True)
    phone = serializers.CharField(required=False, allow_blank=True, max_length=32)
    role_id = serializers.UUIDField(required=False)
    password = serializers.CharField(required=False, allow_blank=True, max_length=256, trim_whitespace=False)
    pin = serializers.RegexField(
        regex=r"^\d{4,6}$",
        required=False,
        allow_blank=True,
        error_messages={"invalid": "PIN must be 4 to 6 numeric digits."},
    )
    all_branches = serializers.BooleanField(required=False)
    branch_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    max_discount_pct_override = serializers.DecimalField(
        max_digits=6, decimal_places=3, required=False, allow_null=True
    )
    is_active = serializers.BooleanField(required=False)


class DeviceEnrollSerializer(serializers.Serializer):
    register_id = serializers.UUIDField()
    device_name = serializers.CharField(max_length=120)


class RegisteredDeviceSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    branch_id = serializers.UUIDField(source="branch.public_id", read_only=True)
    branch_name = serializers.CharField(source="branch.name", read_only=True)
    register_id = serializers.UUIDField(source="register.public_id", read_only=True)
    register_code = serializers.CharField(source="register.code", read_only=True)
    register_name = serializers.CharField(source="register.name", read_only=True)
    enrolled_by_name = serializers.CharField(source="enrolled_by.full_name", read_only=True)

    class Meta:
        model = RegisteredDevice
        fields = [
            "id",
            "device_uuid",
            "device_name",
            "branch_id",
            "branch_name",
            "register_id",
            "register_code",
            "register_name",
            "enrolled_by_name",
            "last_seen_at",
            "revoked_at",
            "is_active",
            "created_at",
        ]


class AuditLogSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    actor_username = serializers.CharField(source="actor.username", read_only=True, default="system")
    actor_name = serializers.CharField(source="actor.full_name", read_only=True, default="System")
    approver_username = serializers.CharField(source="approver.username", read_only=True, allow_null=True)
    branch_code = serializers.CharField(source="branch.code", read_only=True, allow_null=True)
    device_name = serializers.CharField(source="device.device_name", read_only=True, allow_null=True)

    class Meta:
        model = AuditLog
        fields = [
            "id",
            "action",
            "entity_type",
            "entity_id",
            "actor_username",
            "actor_name",
            "approver_username",
            "branch_code",
            "device_name",
            "ip_address",
            "request_id",
            "before_state",
            "after_state",
            "reason",
            "prev_hash",
            "entry_hash",
            "created_at",
        ]
