"""
Accounts domain models:
- Permission (seeded capability dictionary)
- Role & RolePermission (tenant-customizable permission bundles)
- User (Argon2 password + Argon2 PIN, per-tenant username, lockout state)
- UserPermissionOverride & UserBranchAssignment
- RegisteredDevice (cryptographically bound terminal required for PIN login)
- RefreshSession (rotating server-revocable refresh token store)
- LoginAttempt (DB-backed rate limiting & lockout history)
- AuditLog (append-only SHA-256 hash-chained security & financial audit trail)
"""
from __future__ import annotations

import re
import uuid
from typing import Any, Optional

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.models import PermissionsMixin
from django.db import models
from django.utils import timezone

from backend.common.models import (
    AppendOnlyTenantModel,
    BranchScopedModel,
    PublicUUIDModel,
    TenantScopedModel,
    TimeStampedModel,
)

PIN_REGEX = re.compile(r"^\d{4,6}$")


class Permission(models.Model):
    """Global seeded capability catalog (e.g. `sales.void`, `accounts.manage_users_roles`)."""

    code = models.CharField(max_length=80, unique=True, db_index=True)
    module = models.CharField(max_length=32, db_index=True)
    name = models.CharField(max_length=120)
    description = models.CharField(max_length=255, blank=True, default="")
    supports_pin_override = models.BooleanField(default=False)

    class Meta:
        db_table = "accounts_permission"
        ordering = ["module", "code"]

    def __str__(self) -> str:
        return self.code


class Role(TenantScopedModel):
    """Tenant-owned role bundle of granular Permissions."""

    code = models.SlugField(max_length=48)
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=255, blank=True, default="")
    is_system_role = models.BooleanField(default=False)

    class Meta:
        db_table = "accounts_role"
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["tenant", "code"], name="ux_role_tenant_code"),
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.code})"


class RolePermission(TenantScopedModel):
    role = models.ForeignKey(Role, on_delete=models.CASCADE, related_name="role_permissions")
    permission = models.ForeignKey(Permission, on_delete=models.CASCADE, related_name="role_grants")

    class Meta:
        db_table = "accounts_rolepermission"
        constraints = [
            models.UniqueConstraint(fields=["role", "permission"], name="ux_role_permission"),
        ]


class UserManager(BaseUserManager["User"]):
    def build_login_identifier(self, username: str, tenant_slug: Optional[str]) -> str:
        clean_user = username.strip().lower()
        prefix = tenant_slug.strip().lower() if tenant_slug else "platform"
        return f"{prefix}:{clean_user}"

    def create_user(
        self,
        username: str,
        password: Optional[str] = None,
        *,
        tenant: Any = None,
        pin: Optional[str] = None,
        **extra_fields: Any,
    ) -> "User":
        if not username or not username.strip():
            raise ValueError("Username is required.")
        clean_username = username.strip().lower()
        tenant_slug = tenant.slug if tenant is not None else None
        login_id = self.build_login_identifier(clean_username, tenant_slug)

        user = self.model(
            username=clean_username,
            login_identifier=login_id,
            tenant=tenant,
            **extra_fields,
        )
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        if pin:
            user.set_pin(pin)
        user.save(using=self._db)
        return user

    def create_superuser(self, login_identifier: str, password: str, **extra_fields: Any) -> "User":
        username = login_identifier.split(":", 1)[-1]
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("all_branches", True)
        extra_fields.setdefault("full_name", "Platform Administrator")
        user = self.model(
            username=username,
            login_identifier=f"platform:{username}",
            tenant=None,
            **extra_fields,
        )
        user.set_password(password)
        user.save(using=self._db)
        return user


class User(AbstractBaseUser, PermissionsMixin, PublicUUIDModel, TimeStampedModel):
    """
    Staff or owner user account.
    - `tenant` is required for all business users and NULL only for platform superadmins.
    - `username` is unique within each Tenant (`owner` can exist in Business A and Business B).
    - Both `password` and `pin_hash` are hashed with Argon2id.
    """

    tenant = models.ForeignKey(
        "tenants.Tenant",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="users",
        db_index=True,
    )
    login_identifier = models.CharField(max_length=160, unique=True, db_index=True)
    username = models.CharField(max_length=64)
    full_name = models.CharField(max_length=140)
    email = models.EmailField(blank=True, default="")
    phone = models.CharField(max_length=32, blank=True, default="")
    pin_hash = models.CharField(max_length=255, blank=True, default="")
    primary_role = models.ForeignKey(
        Role,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="users",
    )
    all_branches = models.BooleanField(default=False)
    max_discount_pct_override = models.DecimalField(
        max_digits=6,
        decimal_places=3,
        null=True,
        blank=True,
    )
    is_active = models.BooleanField(default=True, db_index=True)
    is_staff = models.BooleanField(default=False)

    failed_login_count = models.PositiveSmallIntegerField(default=0)
    last_failed_login_at = models.DateTimeField(null=True, blank=True)
    locked_until = models.DateTimeField(null=True, blank=True)
    last_login_at = models.DateTimeField(null=True, blank=True)

    objects = UserManager()

    USERNAME_FIELD = "login_identifier"
    REQUIRED_FIELDS: list[str] = []

    class Meta:
        db_table = "accounts_user"
        ordering = ["full_name", "username"]
        constraints = [
            models.UniqueConstraint(fields=["tenant", "username"], name="ux_user_tenant_username"),
        ]
        indexes = [
            models.Index(fields=["tenant", "is_active"], name="ix_user_tenant_active"),
        ]

    def __str__(self) -> str:
        return f"{self.full_name} ({self.username})"

    @property
    def has_pin(self) -> bool:
        return bool(self.pin_hash)

    def set_pin(self, raw_pin: str) -> None:
        cleaned = str(raw_pin or "").strip()
        if not PIN_REGEX.match(cleaned):
            raise ValueError("PIN must be 4 to 6 numeric digits.")
        self.pin_hash = make_password(cleaned)

    def clear_pin(self) -> None:
        self.pin_hash = ""

    def check_pin(self, raw_pin: str) -> bool:
        if not self.pin_hash or not raw_pin:
            return False
        return check_password(str(raw_pin).strip(), self.pin_hash)

    def is_currently_locked(self) -> bool:
        return bool(self.locked_until and self.locked_until > timezone.now())

    def can_access_branch(self, branch_id: Optional[int]) -> bool:
        if not self.is_active:
            return False
        if self.is_superuser or self.all_branches:
            return True
        if branch_id is None:
            return False
        return UserBranchAssignment.unscoped_objects.filter(
            tenant_id=self.tenant_id,
            user_id=self.pk,
            branch_id=branch_id,
            branch__is_active=True,
        ).exists()

    def effective_capabilities(self, *, branch_id: Optional[int] = None) -> frozenset[str]:
        cache_attr = "_capability_cache"
        cache: dict[Optional[int], frozenset[str]] = getattr(self, cache_attr, {})
        if branch_id in cache:
            return cache[branch_id]

        if not self.is_active:
            result: frozenset[str] = frozenset()
            cache[branch_id] = result
            setattr(self, cache_attr, cache)
            return result

        if self.is_superuser:
            from backend.apps.accounts.capabilities import ALL_CAPABILITY_CODES

            cache[branch_id] = ALL_CAPABILITY_CODES
            setattr(self, cache_attr, cache)
            return ALL_CAPABILITY_CODES

        role_id = self.primary_role_id
        if branch_id is not None and not self.all_branches:
            assignment = (
                UserBranchAssignment.unscoped_objects.filter(
                    tenant_id=self.tenant_id,
                    user_id=self.pk,
                    branch_id=branch_id,
                )
                .only("role_override_id")
                .first()
            )
            if assignment is None:
                cache[branch_id] = frozenset()
                setattr(self, cache_attr, cache)
                return frozenset()
            if assignment.role_override_id is not None:
                role_id = assignment.role_override_id

        codes: set[str] = set()
        if role_id is not None:
            codes.update(
                RolePermission.unscoped_objects.filter(
                    tenant_id=self.tenant_id,
                    role_id=role_id,
                ).values_list("permission__code", flat=True)
            )

        overrides = UserPermissionOverride.unscoped_objects.filter(
            tenant_id=self.tenant_id,
            user_id=self.pk,
        ).values_list("permission__code", "effect")

        for perm_code, effect in overrides:
            if effect == UserPermissionOverride.Effect.ALLOW:
                codes.add(perm_code)
            elif effect == UserPermissionOverride.Effect.DENY:
                codes.discard(perm_code)

        frozen = frozenset(codes)
        cache[branch_id] = frozen
        setattr(self, cache_attr, cache)
        return frozen

    def clear_capability_cache(self) -> None:
        if hasattr(self, "_capability_cache"):
            delattr(self, "_capability_cache")

    def has_capability(self, capability_code: str, *, branch_id: Optional[int] = None) -> bool:
        return capability_code in self.effective_capabilities(branch_id=branch_id)


class UserPermissionOverride(TenantScopedModel):
    class Effect(models.TextChoices):
        ALLOW = "ALLOW", "Allow"
        DENY = "DENY", "Deny"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="permission_overrides")
    permission = models.ForeignKey(Permission, on_delete=models.CASCADE, related_name="user_overrides")
    effect = models.CharField(max_length=8, choices=Effect.choices)

    class Meta:
        db_table = "accounts_userpermissionoverride"
        constraints = [
            models.UniqueConstraint(fields=["user", "permission"], name="ux_user_perm_override"),
        ]


class UserBranchAssignment(TenantScopedModel):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="branch_assignments")
    branch = models.ForeignKey("tenants.Branch", on_delete=models.CASCADE, related_name="user_assignments")
    role_override = models.ForeignKey(
        Role,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="branch_user_overrides",
    )

    class Meta:
        db_table = "accounts_userbranchassignment"
        constraints = [
            models.UniqueConstraint(fields=["user", "branch"], name="ux_user_branch_assignment"),
        ]


class RegisteredDevice(BranchScopedModel):
    """
    Enrolled counter device. Cashier PIN login is strictly prohibited unless the request
    presents both `device_uuid` and a valid `device_secret` matching `device_secret_hash`.
    """

    register = models.ForeignKey(
        "tenants.Register",
        on_delete=models.PROTECT,
        related_name="devices",
    )
    device_uuid = models.UUIDField(default=uuid.uuid4, editable=False, db_index=True)
    device_name = models.CharField(max_length=120)
    device_secret_hash = models.CharField(max_length=255)
    user_agent = models.CharField(max_length=255, blank=True, default="")
    enrolled_by = models.ForeignKey(
        User,
        on_delete=models.PROTECT,
        related_name="enrolled_devices",
    )
    last_seen_at = models.DateTimeField(default=timezone.now)
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey(
        User,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="revoked_devices",
    )
    is_active = models.BooleanField(default=True, db_index=True)

    class Meta:
        db_table = "accounts_registereddevice"
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["tenant", "device_uuid"], name="ux_device_tenant_uuid"),
        ]

    def verify_secret(self, raw_secret: str) -> bool:
        if not self.is_active or self.revoked_at is not None or not raw_secret:
            return False
        return check_password(raw_secret, self.device_secret_hash)


class RefreshSession(TenantScopedModel):
    """Rotating server-side refresh token tracking for instant revocation and reuse detection."""

    jti = models.CharField(max_length=64, unique=True, db_index=True)
    token_hash = models.CharField(max_length=128)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="refresh_sessions")
    branch = models.ForeignKey(
        "tenants.Branch",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="refresh_sessions",
    )
    device = models.ForeignKey(
        RegisteredDevice,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="refresh_sessions",
    )
    ip_address = models.CharField(max_length=64, blank=True, default="")
    user_agent = models.CharField(max_length=255, blank=True, default="")
    expires_at = models.DateTimeField(db_index=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    replaced_by_jti = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        db_table = "accounts_refreshsession"
        indexes = [
            models.Index(fields=["tenant", "user", "revoked_at"], name="ix_refresh_user_active"),
        ]


class LoginAttempt(models.Model):
    """Append-only authentication attempt log driving DB-backed rate limiting and lockouts."""

    class AuthMethod(models.TextChoices):
        PASSWORD = "PASSWORD", "Password"
        PIN = "PIN", "Cashier PIN"
        UNLOCK = "UNLOCK", "Screen Unlock"
        OVERRIDE = "OVERRIDE", "Supervisor Override"

    tenant = models.ForeignKey(
        "tenants.Tenant",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="login_attempts",
    )
    username = models.CharField(max_length=80, db_index=True)
    device_uuid = models.CharField(max_length=64, blank=True, default="", db_index=True)
    ip_address = models.CharField(max_length=64, blank=True, default="", db_index=True)
    auth_method = models.CharField(max_length=16, choices=AuthMethod.choices)
    succeeded = models.BooleanField(default=False)
    failure_reason = models.CharField(max_length=120, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now, editable=False, db_index=True)

    class Meta:
        db_table = "accounts_loginattempt"
        indexes = [
            models.Index(fields=["ip_address", "created_at"], name="ix_login_ip_time"),
            models.Index(fields=["tenant", "username", "created_at"], name="ix_login_user_time"),
        ]


class AuditLog(AppendOnlyTenantModel):
    """
    Immutable, SHA-256 hash-chained audit record for every sensitive security,
    catalog, stock, pricing, void/refund, permission, and settings operation.
    """

    branch = models.ForeignKey(
        "tenants.Branch",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="audit_logs",
    )
    actor = models.ForeignKey(
        User,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="audit_actions",
    )
    approver = models.ForeignKey(
        User,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="approved_audit_actions",
    )
    device = models.ForeignKey(
        RegisteredDevice,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="audit_logs",
    )
    ip_address = models.CharField(max_length=64, blank=True, default="")
    request_id = models.CharField(max_length=64, blank=True, default="")
    action = models.CharField(max_length=80, db_index=True)
    entity_type = models.CharField(max_length=64, db_index=True)
    entity_id = models.CharField(max_length=64, db_index=True)
    before_state = models.JSONField(default=dict, blank=True)
    after_state = models.JSONField(default=dict, blank=True)
    reason = models.CharField(max_length=255, blank=True, default="")
    prev_hash = models.CharField(max_length=64)
    entry_hash = models.CharField(max_length=64, db_index=True)

    class Meta:
        db_table = "accounts_auditlog"
        ordering = ["-id"]
        indexes = [
            models.Index(fields=["tenant", "branch", "-created_at"], name="ix_audit_branch_time"),
            models.Index(fields=["tenant", "action", "-created_at"], name="ix_audit_action_time"),
        ]
