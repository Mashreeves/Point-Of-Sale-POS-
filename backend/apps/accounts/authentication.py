"""
DRF Authentication class verifying Access JWTs and binding `(tenant_id, branch_id, user_id, device_id)`
into `backend.common.context` for automatic ORM multi-tenant scoping.
"""
from __future__ import annotations

from typing import Optional

from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.request import Request

from backend.apps.accounts.models import RegisteredDevice, User
from backend.apps.accounts.tokens import decode_jwt
from backend.apps.tenants.models import Branch
from backend.common.context import set_context
from backend.common.exceptions import AuthenticationDomainError, PermissionDeniedDomainError


class TillJWTAuthentication(BaseAuthentication):
    keyword = b"bearer"

    def authenticate(self, request: Request) -> Optional[tuple[User, dict[str, object]]]:
        auth_header = get_authorization_header(request).split()
        if not auth_header or auth_header[0].lower() != self.keyword:
            return None
        if len(auth_header) != 2:
            raise AuthenticationDomainError("Invalid Authorization header format.")

        raw_token = auth_header[1].decode("utf-8", errors="replace")
        claims = decode_jwt(raw_token, expected_type="access")

        user_id = claims.get("uid")
        tenant_id = claims.get("tid")
        user = (
            User.objects.select_related("tenant", "primary_role")
            .filter(pk=user_id, is_active=True)
            .first()
        )
        if user is None:
            raise AuthenticationDomainError(
                "Your user account is inactive or no longer exists.",
                how_to_fix="Contact your business owner or sign in with an active account.",
            )
        if user.tenant_id != tenant_id:
            raise AuthenticationDomainError("Tenant session mismatch.")
        if user.tenant is not None and not user.tenant.is_active:
            raise AuthenticationDomainError(
                "This business account is currently suspended.",
                how_to_fix="Contact platform support.",
            )

        # Resolve active branch (from X-Branch-ID header if switched, else token default branch)
        resolved_branch_id: Optional[int] = claims.get("bid")
        header_branch_uuid = request.headers.get("X-Branch-ID", "").strip()
        if header_branch_uuid and user.tenant_id is not None:
            branch = (
                Branch.unscoped_objects.filter(
                    tenant_id=user.tenant_id,
                    public_id=header_branch_uuid,
                    is_active=True,
                )
                .only("id")
                .first()
            )
            if branch is None:
                raise PermissionDeniedDomainError(
                    "The selected branch is not active in your business.",
                    how_to_fix="Switch to an active branch you are assigned to.",
                )
            resolved_branch_id = branch.id

        if resolved_branch_id is not None and not user.can_access_branch(resolved_branch_id):
            raise PermissionDeniedDomainError(
                "You are not assigned to operate in that branch.",
                how_to_fix="Select one of your assigned branches or ask an owner to grant branch access.",
            )

        resolved_device_id: Optional[int] = claims.get("did")
        header_device_uuid = request.headers.get("X-Device-ID", "").strip()
        if header_device_uuid and user.tenant_id is not None and resolved_device_id is None:
            dev = (
                RegisteredDevice.unscoped_objects.filter(
                    tenant_id=user.tenant_id,
                    device_uuid=header_device_uuid,
                    is_active=True,
                )
                .only("id")
                .first()
            )
            if dev is not None:
                resolved_device_id = dev.id

        set_context(
            tenant_id=user.tenant_id,
            branch_id=resolved_branch_id,
            user_id=user.id,
            device_id=resolved_device_id,
        )
        return user, claims

    def authenticate_header(self, request: Request) -> str:
        return "Bearer"


try:
    from drf_spectacular.extensions import OpenApiAuthenticationExtension

    class TillJWTAuthenticationScheme(OpenApiAuthenticationExtension):
        target_class = "backend.apps.accounts.authentication.TillJWTAuthentication"
        name = "BearerAuth"

        def get_security_definition(self, auto_schema):
            return {
                "type": "http",
                "scheme": "bearer",
                "bearerFormat": "JWT",
            }
except ImportError:
    pass
