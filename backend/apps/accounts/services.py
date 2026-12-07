"""
Accounts domain services:
- Capability & default role seeding
- End-to-end Tenant + Branch + Register + Owner provisioning
- Password login, Registered-Device PIN login, Refresh rotation, Unlock, Logout
- Single-use Supervisor PIN override tokens
- Device enrollment & revocation
- Staff user & custom Role administration with last-owner protection and AuditLog
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, Optional

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.text import slugify

from backend.apps.accounts.audit import record_audit_event
from backend.apps.accounts.capabilities import CAPABILITIES, DEFAULT_ROLE_TEMPLATES
from backend.apps.accounts.models import (
    LoginAttempt,
    Permission,
    RefreshSession,
    RegisteredDevice,
    Role,
    RolePermission,
    User,
    UserBranchAssignment,
)
from backend.apps.accounts.tokens import (
    decode_jwt,
    encode_jwt,
    generate_opaque_secret,
    hash_opaque_token,
    issue_access_token,
)
from backend.apps.tenants.models import (
    Branch,
    BusinessSettings,
    BusinessType,
    Register,
    Tenant,
    default_modules_for_business_type,
)
from backend.apps.tenants.selectors import get_branch_by_public_id, get_register_by_public_id
from backend.common.context import tenant_context
from backend.common.exceptions import (
    AccountLockedDomainError,
    AuthenticationDomainError,
    ConflictDomainError,
    DomainError,
    PermissionDeniedDomainError,
    ResourceNotFoundDomainError,
)


@dataclass(frozen=True)
class AuthSessionResult:
    user: User
    tenant: Tenant
    branch: Branch
    device: Optional[RegisteredDevice]
    access_token: str
    access_expires_in: int
    raw_refresh_cookie: str
    refresh_max_age: int


def sync_permission_catalog() -> dict[str, Permission]:
    """Idempotently synchronize the global capability dictionary in MySQL."""
    existing = {p.code: p for p in Permission.objects.all()}
    result: dict[str, Permission] = {}
    for spec in CAPABILITIES:
        perm = existing.get(spec.code)
        if perm is None:
            perm = Permission.objects.create(
                code=spec.code,
                module=spec.module,
                name=spec.name,
                description=spec.description,
                supports_pin_override=spec.supports_pin_override,
            )
        else:
            changed = False
            for attr in ("module", "name", "description", "supports_pin_override"):
                if getattr(perm, attr) != getattr(spec, attr):
                    setattr(perm, attr, getattr(spec, attr))
                    changed = True
            if changed:
                perm.save()
        result[spec.code] = perm
    return result


@transaction.atomic
def seed_default_roles_for_tenant(tenant: Tenant) -> dict[str, Role]:
    perm_map = sync_permission_catalog()
    roles_by_code: dict[str, Role] = {}
    with tenant_context(tenant.id):
        for code, template in DEFAULT_ROLE_TEMPLATES.items():
            role, _ = Role.objects.get_or_create(
                tenant=tenant,
                code=code,
                defaults={
                    "name": str(template["name"]),
                    "description": str(template["description"]),
                    "is_system_role": True,
                },
            )
            existing_codes = set(
                RolePermission.objects.filter(role=role).values_list("permission__code", flat=True)
            )
            to_create = [
                RolePermission(tenant=tenant, role=role, permission=perm_map[cap_code])
                for cap_code in template["capabilities"]  # type: ignore[union-attr]
                if cap_code in perm_map and cap_code not in existing_codes
            ]
            if to_create:
                RolePermission.objects.bulk_create(to_create)
            roles_by_code[code] = role
    return roles_by_code


@transaction.atomic
def provision_tenant_with_owner(
    *,
    business_name: str,
    slug: Optional[str] = None,
    business_type: str = BusinessType.RETAIL,
    currency_code: str = "KES",
    owner_username: str = "owner",
    owner_full_name: str = "Business Owner",
    owner_password: str,
    owner_pin: Optional[str] = None,
    owner_email: str = "",
    owner_phone: str = "",
    main_branch_name: str = "Main Branch",
    main_branch_code: str = "MAIN",
    kra_pin: str = "",
    address: str = "",
    phone: str = "",
) -> tuple[Tenant, Branch, Register, User]:
    clean_slug = slugify(slug or business_name)[:80]
    if not clean_slug:
        raise DomainError("Business name or slug must contain letters or numbers.")
    if Tenant.objects.filter(slug=clean_slug).exists():
        raise ConflictDomainError(
            f"A business with ID '{clean_slug}' already exists.",
            how_to_fix="Choose a slightly different business ID / slug.",
        )

    validate_password(owner_password)

    tenant = Tenant.objects.create(
        name=business_name.strip(),
        legal_name=business_name.strip(),
        slug=clean_slug,
        business_type=business_type,
        enabled_modules=default_modules_for_business_type(business_type),
        currency_code=currency_code.upper(),
        kra_pin=kra_pin.strip(),
        address=address.strip(),
        phone=phone.strip(),
    )

    with tenant_context(tenant.id):
        BusinessSettings.objects.create(tenant=tenant, branch=None)
        branch = Branch.objects.create(
            tenant=tenant,
            code=main_branch_code.strip().upper(),
            name=main_branch_name.strip(),
            address=address.strip(),
            phone=phone.strip(),
            timezone=tenant.default_timezone,
            is_main=True,
            is_active=True,
        )
        register = Register.objects.create(
            tenant=tenant,
            branch=branch,
            code="TILL-01",
            name="Till 01 - Main Counter",
            receipt_prefix="RCP",
            allow_offline_sales=True,
            is_active=True,
        )
        roles = seed_default_roles_for_tenant(tenant)
        owner_user = User.objects.create_user(
            username=owner_username,
            password=owner_password,
            pin=owner_pin,
            tenant=tenant,
            full_name=owner_full_name.strip(),
            email=owner_email.strip(),
            phone=owner_phone.strip(),
            primary_role=roles["owner"],
            all_branches=True,
            is_active=True,
        )
        record_audit_event(
            tenant_id=tenant.id,
            branch_id=branch.id,
            actor_id=owner_user.id,
            action="TENANT_PROVISIONED",
            entity_type="Tenant",
            entity_id=str(tenant.public_id),
            after_state={
                "slug": tenant.slug,
                "business_type": tenant.business_type,
                "owner_username": owner_user.username,
            },
        )
    return tenant, branch, register, owner_user


# ---------------------------------------------------------------------------
# Rate Limiting, Lockout & Session Issuance Helpers
# ---------------------------------------------------------------------------


def _check_ip_velocity(ip_address: str) -> None:
    if not ip_address:
        return
    window_start = timezone.now() - timedelta(minutes=15)
    recent_failures = LoginAttempt.objects.filter(
        ip_address=ip_address,
        succeeded=False,
        created_at__gte=window_start,
    ).count()
    if recent_failures >= 25:
        raise DomainError(
            "Too many failed sign-in attempts from this network.",
            code="IP_RATE_LIMITED",
            how_to_fix="Wait 15 minutes before trying again.",
            status_code=429,
        )


def _enforce_not_locked(user: User) -> None:
    if user.is_currently_locked():
        remaining_min = max(1, int(((user.locked_until - timezone.now()).total_seconds() + 59) // 60))  # type: ignore[operator]
        raise AccountLockedDomainError(
            f"This account is temporarily locked for {remaining_min} more minute(s) after repeated failed attempts.",
            how_to_fix="Wait for the lockout timer to expire or ask a manager/owner to unlock your account.",
        )


def _record_failure(
    *,
    tenant: Optional[Tenant],
    user: Optional[User],
    username: str,
    device_uuid: str,
    ip_address: str,
    auth_method: str,
    reason: str,
) -> None:
    LoginAttempt.objects.create(
        tenant=tenant,
        username=username[:80],
        device_uuid=device_uuid[:64],
        ip_address=ip_address[:64],
        auth_method=auth_method,
        succeeded=False,
        failure_reason=reason[:120],
    )
    if user is not None and tenant is not None:
        now = timezone.now()
        window_minutes = int(getattr(settings, "AUTH_LOCKOUT_MINUTES", 15))
        threshold = int(getattr(settings, "AUTH_LOCKOUT_THRESHOLD", 5))
        if user.last_failed_login_at and (now - user.last_failed_login_at) > timedelta(minutes=window_minutes):
            user.failed_login_count = 1
        else:
            user.failed_login_count += 1
        user.last_failed_login_at = now

        just_locked = False
        if user.failed_login_count >= threshold:
            user.locked_until = now + timedelta(minutes=window_minutes)
            just_locked = True
        user.save(update_fields=["failed_login_count", "last_failed_login_at", "locked_until", "updated_at"])

        if just_locked:
            record_audit_event(
                tenant_id=tenant.id,
                actor_id=user.id,
                action="AUTH_ACCOUNT_LOCKED",
                entity_type="User",
                entity_id=str(user.public_id),
                after_state={"failed_login_count": user.failed_login_count, "auth_method": auth_method},
                reason=f"Locked after {user.failed_login_count} failed {auth_method} attempts.",
            )


def _record_success(
    *,
    tenant: Tenant,
    user: User,
    branch: Branch,
    device: Optional[RegisteredDevice],
    ip_address: str,
    auth_method: str,
) -> None:
    now = timezone.now()
    LoginAttempt.objects.create(
        tenant=tenant,
        username=user.username,
        device_uuid=str(device.device_uuid) if device else "",
        ip_address=ip_address[:64],
        auth_method=auth_method,
        succeeded=True,
    )
    user.failed_login_count = 0
    user.locked_until = None
    user.last_login_at = now
    user.save(update_fields=["failed_login_count", "locked_until", "last_login_at", "updated_at"])
    if device is not None:
        device.last_seen_at = now
        device.save(update_fields=["last_seen_at", "updated_at"])

    record_audit_event(
        tenant_id=tenant.id,
        branch_id=branch.id,
        actor_id=user.id,
        device_id=device.id if device else None,
        action=f"AUTH_LOGIN_{auth_method}",
        entity_type="User",
        entity_id=str(user.public_id),
        after_state={"branch": branch.code, "device": device.device_name if device else "browser"},
    )


def _create_session_tokens(
    *,
    user: User,
    tenant: Tenant,
    branch: Branch,
    device: Optional[RegisteredDevice],
    ip_address: str,
    user_agent: str,
) -> AuthSessionResult:
    access_token, access_ttl = issue_access_token(
        user_id=user.id,
        user_public_id=str(user.public_id),
        tenant_id=tenant.id,
        branch_id=branch.id,
        device_id=device.id if device else None,
    )
    jti = uuid.uuid4().hex
    raw_secret = generate_opaque_secret(32)
    refresh_hours = int(getattr(settings, "JWT_REFRESH_TTL_HOURS", 12))
    refresh_max_age = refresh_hours * 3600

    with tenant_context(tenant.id, branch_id=branch.id, user_id=user.id):
        RefreshSession.objects.create(
            tenant=tenant,
            jti=jti,
            token_hash=hash_opaque_token(raw_secret),
            user=user,
            branch=branch,
            device=device,
            ip_address=ip_address[:64],
            user_agent=user_agent[:255],
            expires_at=timezone.now() + timedelta(seconds=refresh_max_age),
        )

    return AuthSessionResult(
        user=user,
        tenant=tenant,
        branch=branch,
        device=device,
        access_token=access_token,
        access_expires_in=access_ttl,
        raw_refresh_cookie=f"{jti}.{raw_secret}",
        refresh_max_age=refresh_max_age,
    )


def verify_enrolled_device(
    *,
    device_uuid: Optional[str],
    device_secret: Optional[str],
) -> Optional[RegisteredDevice]:
    if not device_uuid or not device_secret:
        return None
    try:
        parsed_uuid = uuid.UUID(str(device_uuid).strip())
    except ValueError:
        return None
    device = (
        RegisteredDevice.unscoped_objects.select_related("tenant", "branch", "register")
        .filter(device_uuid=parsed_uuid, is_active=True, revoked_at__isnull=True)
        .first()
    )
    if device is None or not device.tenant.is_active or not device.branch.is_active:
        return None
    if not device.verify_secret(device_secret):
        return None
    return device


def _resolve_default_branch_for_user(
    *,
    user: User,
    tenant: Tenant,
    requested_branch_public_id: Optional[str] = None,
    enrolled_device: Optional[RegisteredDevice] = None,
) -> Branch:
    if requested_branch_public_id:
        branch = Branch.unscoped_objects.filter(
            tenant=tenant,
            public_id=requested_branch_public_id,
            is_active=True,
        ).first()
        if branch is None or not user.can_access_branch(branch.id):
            raise PermissionDeniedDomainError(
                "You do not have access to the selected branch.",
                how_to_fix="Choose an active branch assigned to your account.",
            )
        return branch

    if enrolled_device is not None and enrolled_device.tenant_id == tenant.id:
        if user.can_access_branch(enrolled_device.branch_id):
            return enrolled_device.branch

    if user.all_branches:
        branch = Branch.unscoped_objects.filter(tenant=tenant, is_active=True).order_by("-is_main", "id").first()
    else:
        branch_ids = UserBranchAssignment.unscoped_objects.filter(
            tenant=tenant,
            user=user,
        ).values_list("branch_id", flat=True)
        branch = (
            Branch.unscoped_objects.filter(tenant=tenant, id__in=branch_ids, is_active=True)
            .order_by("-is_main", "id")
            .first()
        )

    if branch is None:
        raise PermissionDeniedDomainError(
            "Your account is not assigned to any active branch.",
            how_to_fix="Ask your business owner to assign you to at least one branch.",
        )
    return branch


def authenticate_with_password(
    *,
    username: str,
    password: str,
    business_slug: Optional[str] = None,
    branch_public_id: Optional[str] = None,
    device_uuid: Optional[str] = None,
    device_secret: Optional[str] = None,
    ip_address: str = "",
    user_agent: str = "",
) -> AuthSessionResult:
    _check_ip_velocity(ip_address)
    clean_username = username.strip().lower()
    device = verify_enrolled_device(device_uuid=device_uuid, device_secret=device_secret)

    tenant: Optional[Tenant] = None
    if business_slug and business_slug.strip():
        tenant = Tenant.objects.filter(slug=business_slug.strip().lower(), is_active=True).first()
    elif device is not None:
        tenant = device.tenant
    else:
        active_tenants = list(Tenant.objects.filter(is_active=True)[:2])
        if len(active_tenants) == 1:
            tenant = active_tenants[0]
        elif len(active_tenants) > 1:
            raise DomainError(
                "Enter your Business ID to sign in.",
                code="BUSINESS_SLUG_REQUIRED",
                how_to_fix="Type your business ID (for example 'simba-mart') along with your username and password.",
                field_errors={"business_slug": ["Business ID is required on multi-business installations."]},
            )

    if tenant is None:
        _record_failure(
            tenant=None,
            user=None,
            username=clean_username,
            device_uuid=device_uuid or "",
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.PASSWORD,
            reason="unknown_tenant",
        )
        raise AuthenticationDomainError(
            "Invalid business ID, username, or password.",
            how_to_fix="Double-check your Business ID, username, and password.",
        )

    user = (
        User.objects.select_related("tenant", "primary_role")
        .filter(tenant=tenant, username=clean_username)
        .first()
    )
    if user is None:
        _record_failure(
            tenant=tenant,
            user=None,
            username=clean_username,
            device_uuid=device_uuid or "",
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.PASSWORD,
            reason="unknown_user",
        )
        raise AuthenticationDomainError(
            "Invalid username or password.",
            how_to_fix="Check your username and password and try again.",
        )

    if not user.is_active:
        _record_failure(
            tenant=tenant,
            user=user,
            username=clean_username,
            device_uuid=device_uuid or "",
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.PASSWORD,
            reason="inactive_user",
        )
        raise AuthenticationDomainError(
            "This staff account has been deactivated.",
            how_to_fix="Ask your business owner or manager to activate your account.",
        )

    _enforce_not_locked(user)

    if not user.has_usable_password() or not user.check_password(password):
        _record_failure(
            tenant=tenant,
            user=user,
            username=clean_username,
            device_uuid=device_uuid or "",
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.PASSWORD,
            reason="bad_password",
        )
        raise AuthenticationDomainError(
            "Invalid username or password.",
            how_to_fix="Check your spelling and caps lock, or use PIN sign-in on an enrolled till.",
        )

    matched_device = device if (device and device.tenant_id == tenant.id) else None
    branch = _resolve_default_branch_for_user(
        user=user,
        tenant=tenant,
        requested_branch_public_id=branch_public_id,
        enrolled_device=matched_device,
    )
    _record_success(
        tenant=tenant,
        user=user,
        branch=branch,
        device=matched_device,
        ip_address=ip_address,
        auth_method=LoginAttempt.AuthMethod.PASSWORD,
    )
    return _create_session_tokens(
        user=user,
        tenant=tenant,
        branch=branch,
        device=matched_device,
        ip_address=ip_address,
        user_agent=user_agent,
    )


def authenticate_with_pin(
    *,
    username: str,
    pin: str,
    device_uuid: Optional[str],
    device_secret: Optional[str],
    ip_address: str = "",
    user_agent: str = "",
) -> AuthSessionResult:
    """
    Rule 6: PIN login is ONLY permitted on enrolled RegisteredDevices.
    """
    _check_ip_velocity(ip_address)
    clean_username = username.strip().lower()
    device = verify_enrolled_device(device_uuid=device_uuid, device_secret=device_secret)
    if device is None:
        _record_failure(
            tenant=None,
            user=None,
            username=clean_username,
            device_uuid=device_uuid or "",
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.PIN,
            reason="unenrolled_device",
        )
        raise PermissionDeniedDomainError(
            "PIN sign-in is only enabled on registered till devices.",
            code="DEVICE_NOT_ENROLLED",
            how_to_fix="Have an Owner or Branch Manager sign in with their password and register this device in Settings -> Devices.",
        )

    tenant = device.tenant
    user = (
        User.objects.select_related("tenant", "primary_role")
        .filter(tenant=tenant, username=clean_username)
        .first()
    )
    if user is None:
        _record_failure(
            tenant=tenant,
            user=None,
            username=clean_username,
            device_uuid=str(device.device_uuid),
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.PIN,
            reason="unknown_user",
        )
        raise AuthenticationDomainError(
            "Invalid username or PIN.",
            how_to_fix="Check your username and 4-6 digit PIN.",
        )

    if not user.is_active:
        _record_failure(
            tenant=tenant,
            user=user,
            username=clean_username,
            device_uuid=str(device.device_uuid),
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.PIN,
            reason="inactive_user",
        )
        raise AuthenticationDomainError(
            "This staff account is inactive.",
            how_to_fix="Ask your manager or owner to activate your account.",
        )

    _enforce_not_locked(user)

    if not user.check_pin(pin):
        _record_failure(
            tenant=tenant,
            user=user,
            username=clean_username,
            device_uuid=str(device.device_uuid),
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.PIN,
            reason="bad_pin",
        )
        raise AuthenticationDomainError(
            "Invalid username or PIN.",
            how_to_fix="Re-enter your 4-6 digit PIN carefully.",
        )

    if not user.can_access_branch(device.branch_id):
        raise PermissionDeniedDomainError(
            f"Your account is not assigned to {device.branch.name}.",
            how_to_fix="Ask a manager or owner to grant you access to this branch.",
        )

    _record_success(
        tenant=tenant,
        user=user,
        branch=device.branch,
        device=device,
        ip_address=ip_address,
        auth_method=LoginAttempt.AuthMethod.PIN,
    )
    return _create_session_tokens(
        user=user,
        tenant=tenant,
        branch=device.branch,
        device=device,
        ip_address=ip_address,
        user_agent=user_agent,
    )


def rotate_refresh_session(
    *,
    raw_refresh_cookie: str,
    requested_branch_public_id: Optional[str] = None,
    ip_address: str = "",
    user_agent: str = "",
) -> AuthSessionResult:
    if not raw_refresh_cookie or "." not in raw_refresh_cookie:
        raise AuthenticationDomainError("No active refresh session found.", how_to_fix="Sign in to continue.")

    jti, raw_secret = raw_refresh_cookie.split(".", 1)
    session = (
        RefreshSession.unscoped_objects.select_related(
            "tenant", "user", "user__primary_role", "branch", "device", "device__register"
        )
        .filter(jti=jti)
        .first()
    )
    if session is None:
        raise AuthenticationDomainError("Session not recognized.", how_to_fix="Sign in again.")

    now = timezone.now()
    if session.revoked_at is not None:
        # Potential stolen refresh token replay: revoke all active sessions for this user.
        RefreshSession.unscoped_objects.filter(
            tenant_id=session.tenant_id,
            user_id=session.user_id,
            revoked_at__isnull=True,
        ).update(revoked_at=now)
        record_audit_event(
            tenant_id=session.tenant_id,
            actor_id=session.user_id,
            action="AUTH_REFRESH_REUSE_REVOKED",
            entity_type="RefreshSession",
            entity_id=jti,
            reason="Revoked user sessions after replayed refresh token.",
        )
        raise AuthenticationDomainError("Session expired for security reasons.", how_to_fix="Sign in again.")

    if session.expires_at <= now or hash_opaque_token(raw_secret) != session.token_hash:
        session.revoked_at = now
        session.save(update_fields=["revoked_at", "updated_at"])
        raise AuthenticationDomainError("Your shift session has expired.", how_to_fix="Sign in again.")

    user = session.user
    tenant = session.tenant
    if not user.is_active or not tenant.is_active:
        session.revoked_at = now
        session.save(update_fields=["revoked_at", "updated_at"])
        raise AuthenticationDomainError("Account is no longer active.")

    device = session.device if (session.device and session.device.is_active) else None
    branch = _resolve_default_branch_for_user(
        user=user,
        tenant=tenant,
        requested_branch_public_id=requested_branch_public_id
        or (str(session.branch.public_id) if session.branch else None),
        enrolled_device=device,
    )

    new_result = _create_session_tokens(
        user=user,
        tenant=tenant,
        branch=branch,
        device=device,
        ip_address=ip_address,
        user_agent=user_agent,
    )
    new_jti = new_result.raw_refresh_cookie.split(".", 1)[0]
    session.revoked_at = now
    session.replaced_by_jti = new_jti
    session.save(update_fields=["revoked_at", "replaced_by_jti", "updated_at"])
    return new_result


def logout_refresh_session(*, raw_refresh_cookie: Optional[str], actor: Optional[User]) -> None:
    if raw_refresh_cookie and "." in raw_refresh_cookie:
        jti, _ = raw_refresh_cookie.split(".", 1)
        session = RefreshSession.unscoped_objects.filter(jti=jti, revoked_at__isnull=True).first()
        if session is not None:
            session.revoked_at = timezone.now()
            session.save(update_fields=["revoked_at", "updated_at"])
    if actor is not None and actor.tenant_id is not None:
        record_audit_event(
            tenant_id=actor.tenant_id,
            actor_id=actor.id,
            action="AUTH_LOGOUT",
            entity_type="User",
            entity_id=str(actor.public_id),
        )


def unlock_inactivity_lock(*, user: User, pin_or_password: str, ip_address: str = "") -> None:
    _check_ip_velocity(ip_address)
    _enforce_not_locked(user)
    tenant = user.tenant
    matched = user.check_pin(pin_or_password) or (
        not user.has_pin and user.has_usable_password() and user.check_password(pin_or_password)
    )
    if not matched:
        _record_failure(
            tenant=tenant,
            user=user,
            username=user.username,
            device_uuid="",
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.UNLOCK,
            reason="bad_unlock_pin",
        )
        raise AuthenticationDomainError(
            "Incorrect PIN.",
            how_to_fix="Enter your 4-6 digit PIN or click Switch User.",
        )

    user.failed_login_count = 0
    user.locked_until = None
    user.save(update_fields=["failed_login_count", "locked_until", "updated_at"])
    LoginAttempt.objects.create(
        tenant=tenant,
        username=user.username,
        ip_address=ip_address[:64],
        auth_method=LoginAttempt.AuthMethod.UNLOCK,
        succeeded=True,
    )


def issue_supervisor_override_token(
    *,
    requested_by: User,
    branch: Branch,
    supervisor_username: str,
    supervisor_pin: str,
    capability_code: str,
    reason: str,
    ip_address: str = "",
) -> tuple[str, User]:
    _check_ip_velocity(ip_address)
    clean_user = supervisor_username.strip().lower()
    supervisor = (
        User.objects.select_related("primary_role", "tenant")
        .filter(tenant_id=branch.tenant_id, username=clean_user)
        .first()
    )
    if supervisor is None or not supervisor.is_active:
        _record_failure(
            tenant=branch.tenant,
            user=supervisor,
            username=clean_user,
            device_uuid="",
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.OVERRIDE,
            reason="unknown_or_inactive_supervisor",
        )
        raise AuthenticationDomainError(
            "Supervisor account not found or inactive.",
            how_to_fix="Ask an active Branch Manager, Supervisor, or Owner to enter their username and PIN.",
        )

    _enforce_not_locked(supervisor)
    if not supervisor.check_pin(supervisor_pin):
        _record_failure(
            tenant=branch.tenant,
            user=supervisor,
            username=clean_user,
            device_uuid="",
            ip_address=ip_address,
            auth_method=LoginAttempt.AuthMethod.OVERRIDE,
            reason="bad_supervisor_pin",
        )
        raise AuthenticationDomainError("Incorrect supervisor PIN.")

    if not supervisor.can_access_branch(branch.id) or not supervisor.has_capability(
        capability_code, branch_id=branch.id
    ):
        raise PermissionDeniedDomainError(
            f"{supervisor.full_name} does not hold the '{capability_code}' permission at {branch.name}.",
            how_to_fix="Ask an Owner or Branch Manager with this permission to approve.",
        )

    ttl = int(getattr(settings, "AUTH_OVERRIDE_TOKEN_TTL_SECONDS", 120))
    token = encode_jwt(
        {
            "typ": "override",
            "tid": branch.tenant_id,
            "bid": branch.id,
            "approver_id": supervisor.id,
            "approver_uuid": str(supervisor.public_id),
            "requested_by_id": requested_by.id,
            "cap": capability_code,
            "reason": reason.strip()[:200],
        },
        ttl_seconds=ttl,
    )
    record_audit_event(
        tenant_id=branch.tenant_id,
        branch_id=branch.id,
        actor_id=requested_by.id,
        approver_id=supervisor.id,
        action="SUPERVISOR_OVERRIDE_ISSUED",
        entity_type="Permission",
        entity_id=capability_code,
        after_state={"capability": capability_code, "supervisor": supervisor.username},
        reason=reason.strip()[:255],
    )
    return token, supervisor


def verify_supervisor_override_token(
    *,
    raw_token: str,
    tenant_id: int,
    branch_id: int,
    required_capability: str,
) -> int:
    """Validate an override token and return `approver_id`."""
    claims = decode_jwt(raw_token, expected_type="override")
    if (
        claims.get("tid") != tenant_id
        or claims.get("bid") != branch_id
        or claims.get("cap") != required_capability
    ):
        raise PermissionDeniedDomainError(
            "Supervisor approval token does not match this branch or action.",
            how_to_fix="Request a fresh supervisor PIN approval for this action.",
        )
    return int(claims["approver_id"])


# ---------------------------------------------------------------------------
# Device Enrollment & Revocation
# ---------------------------------------------------------------------------


@transaction.atomic
def enroll_registered_device(
    *,
    actor: User,
    register_public_id: str,
    device_name: str,
    user_agent: str = "",
) -> tuple[RegisteredDevice, str]:
    register = get_register_by_public_id(register_public_id)
    if not register.is_active or not register.branch.is_active:
        raise DomainError(
            "Cannot enroll a device on an inactive register or branch.",
            how_to_fix="Activate the branch and register first.",
        )
    if not actor.can_access_branch(register.branch_id):
        raise PermissionDeniedDomainError("You cannot enroll devices for a branch you are not assigned to.")

    raw_secret = generate_opaque_secret(32)
    device = RegisteredDevice.objects.create(
        tenant_id=register.tenant_id,
        branch=register.branch,
        register=register,
        device_name=device_name.strip(),
        device_secret_hash=make_password(raw_secret),
        user_agent=user_agent[:255],
        enrolled_by=actor,
        is_active=True,
    )
    record_audit_event(
        tenant_id=register.tenant_id,
        branch_id=register.branch_id,
        actor_id=actor.id,
        device_id=device.id,
        action="DEVICE_ENROLLED",
        entity_type="RegisteredDevice",
        entity_id=str(device.public_id),
        after_state={
            "device_uuid": str(device.device_uuid),
            "device_name": device.device_name,
            "register": register.code,
            "branch": register.branch.code,
        },
    )
    return device, raw_secret


@transaction.atomic
def revoke_registered_device(*, actor: User, device: RegisteredDevice, reason: str = "") -> RegisteredDevice:
    if not device.is_active:
        return device
    now = timezone.now()
    device.is_active = False
    device.revoked_at = now
    device.revoked_by = actor
    device.save(update_fields=["is_active", "revoked_at", "revoked_by", "updated_at"])

    RefreshSession.objects.filter(device=device, revoked_at__isnull=True).update(revoked_at=now)
    record_audit_event(
        tenant_id=device.tenant_id,
        branch_id=device.branch_id,
        actor_id=actor.id,
        device_id=device.id,
        action="DEVICE_REVOKED",
        entity_type="RegisteredDevice",
        entity_id=str(device.public_id),
        before_state={"is_active": True},
        after_state={"is_active": False},
        reason=reason.strip()[:255] or "Revoked by administrator",
    )
    return device


# ---------------------------------------------------------------------------
# Staff User & Custom Role Management
# ---------------------------------------------------------------------------


def _count_other_active_user_admins(*, tenant_id: int, exclude_user_id: int) -> int:
    candidates = User.objects.filter(tenant_id=tenant_id, is_active=True).exclude(pk=exclude_user_id)
    count = 0
    for candidate in candidates.select_related("primary_role"):
        if candidate.has_capability("accounts.manage_users_roles") and candidate.has_capability(
            "tenants.manage_settings"
        ):
            count += 1
    return count


@transaction.atomic
def create_staff_user(*, actor: User, data: dict[str, Any]) -> User:
    if actor.tenant is None:
        raise DomainError("Business context required.")
    tenant = actor.tenant
    clean_username = str(data["username"]).strip().lower()
    if User.objects.filter(tenant=tenant, username=clean_username).exists():
        raise ConflictDomainError(
            f"Username '{clean_username}' is already taken in your business.",
            how_to_fix="Choose a unique username such as 'wanjiku2'.",
        )

    role = Role.objects.filter(public_id=data["role_id"]).first()
    if role is None:
        raise ResourceNotFoundDomainError("Selected role was not found in your business.")

    raw_password = data.get("password")
    if raw_password:
        try:
            validate_password(raw_password)
        except DjangoValidationError as exc:
            raise DomainError(exc.messages[0], field_errors={"password": list(exc.messages)}) from exc

    raw_pin = data.get("pin")
    all_branches = bool(data.get("all_branches", role.code == "owner"))

    try:
        new_user = User.objects.create_user(
            username=clean_username,
            password=raw_password or None,
            pin=raw_pin or None,
            tenant=tenant,
            full_name=str(data["full_name"]).strip(),
            email=str(data.get("email", "")).strip(),
            phone=str(data.get("phone", "")).strip(),
            primary_role=role,
            all_branches=all_branches,
            max_discount_pct_override=data.get("max_discount_pct_override"),
            is_active=True,
        )
    except (ValueError, IntegrityError) as exc:
        raise DomainError(str(exc)) from exc

    branch_uuids: list[str] = [str(b) for b in data.get("branch_ids", [])]
    if not all_branches:
        if not branch_uuids:
            default_branch = Branch.objects.filter(is_active=True).order_by("-is_main", "id").first()
            if default_branch:
                UserBranchAssignment.objects.create(tenant=tenant, user=new_user, branch=default_branch)
        else:
            for b_uuid in branch_uuids:
                branch = get_branch_by_public_id(b_uuid)
                UserBranchAssignment.objects.get_or_create(tenant=tenant, user=new_user, branch=branch)

    record_audit_event(
        tenant_id=tenant.id,
        actor_id=actor.id,
        action="USER_CREATED",
        entity_type="User",
        entity_id=str(new_user.public_id),
        after_state={
            "username": new_user.username,
            "full_name": new_user.full_name,
            "role": role.code,
            "all_branches": new_user.all_branches,
            "has_pin": new_user.has_pin,
        },
    )
    return new_user


@transaction.atomic
def update_staff_user(*, actor: User, target_user: User, updates: dict[str, Any]) -> User:
    if actor.tenant_id != target_user.tenant_id or target_user.tenant_id is None:
        raise ResourceNotFoundDomainError("Staff user not found.")

    before = {
        "full_name": target_user.full_name,
        "role": target_user.primary_role.code if target_user.primary_role else None,
        "is_active": target_user.is_active,
        "all_branches": target_user.all_branches,
    }

    if "is_active" in updates and not updates["is_active"] and target_user.id == actor.id:
        raise DomainError(
            "You cannot deactivate the account you are currently signed in with.",
            code="SELF_DEACTIVATION_BLOCKED",
            how_to_fix="Sign in with another owner account if you need to retire this user.",
        )

    new_role: Optional[Role] = target_user.primary_role
    if "role_id" in updates and updates["role_id"] is not None:
        new_role = Role.objects.filter(public_id=updates["role_id"]).first()
        if new_role is None:
            raise ResourceNotFoundDomainError("Selected role was not found.")

    was_admin = target_user.has_capability("accounts.manage_users_roles") and target_user.has_capability(
        "tenants.manage_settings"
    )
    will_deactivate = "is_active" in updates and not updates["is_active"]
    will_lose_admin_role = False
    if new_role and new_role.id != target_user.primary_role_id:
        new_role_caps = set(
            RolePermission.objects.filter(role=new_role).values_list("permission__code", flat=True)
        )
        if not {"accounts.manage_users_roles", "tenants.manage_settings"}.issubset(new_role_caps):
            will_lose_admin_role = True

    if was_admin and (will_deactivate or will_lose_admin_role):
        if _count_other_active_user_admins(tenant_id=target_user.tenant_id, exclude_user_id=target_user.id) == 0:
            raise DomainError(
                "You cannot remove or deactivate the last active Owner of this business.",
                code="LAST_OWNER_PROTECTED",
                how_to_fix="Promote or create another Owner account before changing this user.",
            )

    for field in ("full_name", "email", "phone", "all_branches", "max_discount_pct_override", "is_active"):
        if field in updates:
            setattr(target_user, field, updates[field])

    if new_role is not None:
        target_user.primary_role = new_role

    pin_changed = False
    if "pin" in updates and updates["pin"]:
        try:
            target_user.set_pin(str(updates["pin"]))
            pin_changed = True
        except ValueError as exc:
            raise DomainError(str(exc), field_errors={"pin": [str(exc)]}) from exc

    password_changed = False
    if "password" in updates and updates["password"]:
        try:
            validate_password(updates["password"], user=target_user)
        except DjangoValidationError as exc:
            raise DomainError(exc.messages[0], field_errors={"password": list(exc.messages)}) from exc
        target_user.set_password(updates["password"])
        password_changed = True

    target_user.save()
    target_user.clear_capability_cache()

    if "branch_ids" in updates and updates["branch_ids"] is not None:
        UserBranchAssignment.objects.filter(user=target_user).delete()
        if not target_user.all_branches:
            for b_uuid in updates["branch_ids"]:
                branch = get_branch_by_public_id(b_uuid)
                UserBranchAssignment.objects.get_or_create(
                    tenant_id=target_user.tenant_id,
                    user=target_user,
                    branch=branch,
                )

    if not target_user.is_active:
        RefreshSession.objects.filter(user=target_user, revoked_at__isnull=True).update(revoked_at=timezone.now())

    after = {
        "full_name": target_user.full_name,
        "role": target_user.primary_role.code if target_user.primary_role else None,
        "is_active": target_user.is_active,
        "all_branches": target_user.all_branches,
        "pin_reset": pin_changed,
        "password_reset": password_changed,
    }
    record_audit_event(
        tenant_id=target_user.tenant_id,
        actor_id=actor.id,
        action="USER_UPDATED",
        entity_type="User",
        entity_id=str(target_user.public_id),
        before_state=before,
        after_state=after,
    )
    return target_user


@transaction.atomic
def clear_user_lockout(*, actor: User, target_user: User) -> User:
    target_user.failed_login_count = 0
    target_user.locked_until = None
    target_user.save(update_fields=["failed_login_count", "locked_until", "updated_at"])
    record_audit_event(
        tenant_id=target_user.tenant_id,
        actor_id=actor.id,
        action="USER_LOCKOUT_CLEARED",
        entity_type="User",
        entity_id=str(target_user.public_id),
    )
    return target_user


@transaction.atomic
def save_role_permissions(
    *,
    actor: User,
    name: str,
    description: str,
    capability_codes: list[str],
    role: Optional[Role] = None,
) -> Role:
    if actor.tenant is None:
        raise DomainError("Business context required.")
    tenant = actor.tenant
    perm_map = sync_permission_catalog()
    unknown = [c for c in capability_codes if c not in perm_map]
    if unknown:
        raise DomainError(f"Unknown permission code(s): {', '.join(unknown)}")

    if role is None:
        code = slugify(name)[:48]
        if not code or Role.objects.filter(code=code).exists():
            raise ConflictDomainError(f"A role with code '{code}' already exists.")
        role = Role.objects.create(
            tenant=tenant,
            code=code,
            name=name.strip(),
            description=description.strip(),
            is_system_role=False,
        )
        before_caps: list[str] = []
    else:
        if role.code == "owner" and not {"accounts.manage_users_roles", "tenants.manage_settings"}.issubset(
            set(capability_codes)
        ):
            raise DomainError(
                "The Owner role must retain user and business settings permissions.",
                how_to_fix="Keep 'accounts.manage_users_roles' and 'tenants.manage_settings' enabled on Owner.",
            )
        before_caps = sorted(
            RolePermission.objects.filter(role=role).values_list("permission__code", flat=True)
        )
        role.name = name.strip()
        role.description = description.strip()
        role.save(update_fields=["name", "description", "updated_at"])
        RolePermission.objects.filter(role=role).delete()

    RolePermission.objects.bulk_create(
        [RolePermission(tenant=tenant, role=role, permission=perm_map[c]) for c in sorted(set(capability_codes))]
    )
    record_audit_event(
        tenant_id=tenant.id,
        actor_id=actor.id,
        action="ROLE_SAVED",
        entity_type="Role",
        entity_id=str(role.public_id),
        before_state={"capabilities": before_caps},
        after_state={"name": role.name, "capabilities": sorted(set(capability_codes))},
    )
    return role
