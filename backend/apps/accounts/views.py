"""Thin DRF API views for Auth, Users, Roles, Permissions, Registered Devices, and Audit Logs."""
from __future__ import annotations

from typing import Any, Optional
from uuid import UUID

from django.conf import settings
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from backend.apps.accounts import selectors, services
from backend.apps.accounts.models import RegisteredDevice, User
from backend.apps.accounts.serializers import (
    AuditLogSerializer,
    DeviceEnrollSerializer,
    PasswordLoginSerializer,
    PermissionSerializer,
    PinLoginSerializer,
    RegisteredDeviceSerializer,
    RoleSerializer,
    RoleWriteSerializer,
    StaffUserCreateSerializer,
    StaffUserSerializer,
    StaffUserUpdateSerializer,
    SupervisorOverrideRequestSerializer,
    UnlockSerializer,
)
from backend.apps.tenants import selectors as tenant_selectors
from backend.apps.tenants.models import Branch, Tenant
from backend.apps.tenants.serializers import (
    BranchSerializer,
    BusinessSettingsSerializer,
    TenantProfileSerializer,
)
from backend.common.context import get_current_branch_id, tenant_context
from backend.common.middleware import get_client_ip
from backend.common.pagination import TillPageNumberPagination
from backend.common.permissions import HasCapability


def _extract_device_credentials(request: Request) -> tuple[Optional[str], Optional[str]]:
    header_uuid = request.headers.get("X-Device-ID", "").strip() or None
    cookie_val = request.COOKIES.get(settings.DEVICE_COOKIE_NAME, "").strip()
    cookie_uuid: Optional[str] = None
    cookie_secret: Optional[str] = None
    if "." in cookie_val:
        cookie_uuid, cookie_secret = cookie_val.split(".", 1)
    header_secret = request.headers.get("X-Device-Secret", "").strip() or None
    return header_uuid or cookie_uuid, cookie_secret or header_secret


def _build_session_payload(
    *,
    user: User,
    tenant: Tenant,
    active_branch: Branch,
    device: Optional[RegisteredDevice] = None,
    access_token: Optional[str] = None,
    expires_in: Optional[int] = None,
) -> dict[str, Any]:
    with tenant_context(tenant.id, branch_id=active_branch.id, user_id=user.id):
        accessible_branches = list(tenant_selectors.list_branches_for_user(user))
        eff_settings = tenant_selectors.get_effective_business_settings(branch=active_branch)

    capabilities = sorted(user.effective_capabilities(branch_id=active_branch.id))
    payload: dict[str, Any] = {
        "user": {
            "id": str(user.public_id),
            "username": user.username,
            "full_name": user.full_name,
            "role": user.primary_role.code if user.primary_role else "",
            "role_name": user.primary_role.name if user.primary_role else "",
            "has_pin": user.has_pin,
            "all_branches": user.all_branches,
        },
        "tenant": TenantProfileSerializer(tenant).data,
        "active_branch": BranchSerializer(active_branch).data,
        "branches": BranchSerializer(accessible_branches, many=True).data,
        "settings": BusinessSettingsSerializer(eff_settings).data,
        "enabled_modules": tenant.resolve_modules(branch=active_branch),
        "capabilities": capabilities,
        "device": (
            {
                "device_uuid": str(device.device_uuid),
                "device_name": device.device_name,
                "register_id": str(device.register.public_id),
                "register_code": device.register.code,
                "register_name": device.register.name,
            }
            if device
            else None
        ),
    }
    if access_token is not None:
        payload["access_token"] = access_token
        payload["expires_in"] = expires_in
    return payload


def _attach_refresh_cookie(response: Response, raw_refresh: str, max_age: int) -> None:
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=raw_refresh,
        max_age=max_age,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite="Lax",
        path="/api/v1/auth/",
    )


class DeviceStatusView(APIView):
    """Public pre-login check allowing enrolled counter browsers to display Cashier PIN login."""

    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    @extend_schema(operation_id="auth_device_status", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        dev_uuid, dev_secret = _extract_device_credentials(request)
        device = services.verify_enrolled_device(device_uuid=dev_uuid, device_secret=dev_secret)
        single_tenant = Tenant.objects.filter(is_active=True).count() <= 1
        if device is None:
            return Response(
                {
                    "enrolled": False,
                    "requires_business_slug": not single_tenant,
                }
            )
        return Response(
            {
                "enrolled": True,
                "device_uuid": str(device.device_uuid),
                "device_name": device.device_name,
                "business_name": device.tenant.name,
                "business_slug": device.tenant.slug,
                "branch_id": str(device.branch.public_id),
                "branch_name": device.branch.name,
                "register_code": device.register.code,
                "register_name": device.register.name,
                "requires_business_slug": False,
            }
        )


class PasswordLoginView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]
    serializer_class = PasswordLoginSerializer

    @extend_schema(
        operation_id="auth_password_login",
        request=PasswordLoginSerializer,
        responses={200: OpenApiTypes.OBJECT},
    )
    def post(self, request: Request) -> Response:
        serializer = PasswordLoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        dev_uuid, dev_secret = _extract_device_credentials(request)
        data = serializer.validated_data

        result = services.authenticate_with_password(
            username=data["username"],
            password=data["password"],
            business_slug=data.get("business_slug") or None,
            branch_public_id=str(data["branch_id"]) if data.get("branch_id") else None,
            device_uuid=dev_uuid,
            device_secret=dev_secret,
            ip_address=get_client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT", ""),
        )
        body = _build_session_payload(
            user=result.user,
            tenant=result.tenant,
            active_branch=result.branch,
            device=result.device,
            access_token=result.access_token,
            expires_in=result.access_expires_in,
        )
        response = Response(body, status=status.HTTP_200_OK)
        _attach_refresh_cookie(response, result.raw_refresh_cookie, result.refresh_max_age)
        return response


class PinLoginView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]
    serializer_class = PinLoginSerializer

    @extend_schema(operation_id="auth_pin_login", request=PinLoginSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        serializer = PinLoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        dev_uuid, dev_secret = _extract_device_credentials(request)

        result = services.authenticate_with_pin(
            username=serializer.validated_data["username"],
            pin=serializer.validated_data["pin"],
            device_uuid=dev_uuid,
            device_secret=dev_secret,
            ip_address=get_client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT", ""),
        )
        body = _build_session_payload(
            user=result.user,
            tenant=result.tenant,
            active_branch=result.branch,
            device=result.device,
            access_token=result.access_token,
            expires_in=result.access_expires_in,
        )
        response = Response(body, status=status.HTTP_200_OK)
        _attach_refresh_cookie(response, result.raw_refresh_cookie, result.refresh_max_age)
        return response


class RefreshTokenView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    @extend_schema(operation_id="auth_token_refresh", request=OpenApiTypes.OBJECT, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        raw_cookie = request.COOKIES.get(settings.REFRESH_COOKIE_NAME, "")
        requested_branch = request.data.get("branch_id") or request.headers.get("X-Branch-ID") or None
        result = services.rotate_refresh_session(
            raw_refresh_cookie=raw_cookie,
            requested_branch_public_id=str(requested_branch) if requested_branch else None,
            ip_address=get_client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT", ""),
        )
        body = _build_session_payload(
            user=result.user,
            tenant=result.tenant,
            active_branch=result.branch,
            device=result.device,
            access_token=result.access_token,
            expires_in=result.access_expires_in,
        )
        response = Response(body, status=status.HTTP_200_OK)
        _attach_refresh_cookie(response, result.raw_refresh_cookie, result.refresh_max_age)
        return response


class LogoutView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    @extend_schema(operation_id="auth_logout", request=None, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        raw_cookie = request.COOKIES.get(settings.REFRESH_COOKIE_NAME)
        actor: Optional[User] = None
        try:
            from backend.apps.accounts.authentication import TillJWTAuthentication

            auth_pair = TillJWTAuthentication().authenticate(request)
            if auth_pair:
                actor = auth_pair[0]
        except Exception:
            actor = None

        services.logout_refresh_session(raw_refresh_cookie=raw_cookie, actor=actor)
        response = Response({"ok": True}, status=status.HTTP_200_OK)
        response.delete_cookie(settings.REFRESH_COOKIE_NAME, path="/api/v1/auth/")
        return response


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(operation_id="auth_me_retrieve", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        user: User = request.user
        tenant = tenant_selectors.get_current_tenant()
        branch_id = get_current_branch_id()
        active_branch = (
            Branch.objects.filter(pk=branch_id, is_active=True).first()
            or tenant_selectors.list_branches_for_user(user).first()
        )
        dev_uuid, dev_secret = _extract_device_credentials(request)
        device = services.verify_enrolled_device(device_uuid=dev_uuid, device_secret=dev_secret)
        if device and device.tenant_id != tenant.id:
            device = None

        return Response(
            _build_session_payload(
                user=user,
                tenant=tenant,
                active_branch=active_branch,  # type: ignore[arg-type]
                device=device,
            )
        )


class UnlockView(APIView):
    permission_classes = [IsAuthenticated]
    serializer_class = UnlockSerializer

    @extend_schema(operation_id="auth_unlock", request=UnlockSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request: Request) -> Response:
        serializer = UnlockSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        services.unlock_inactivity_lock(
            user=request.user,
            pin_or_password=serializer.validated_data["pin"],
            ip_address=get_client_ip(request),
        )
        return Response({"ok": True})


class SupervisorOverrideTokenView(APIView):
    permission_classes = [IsAuthenticated]
    serializer_class = SupervisorOverrideRequestSerializer

    @extend_schema(
        operation_id="auth_supervisor_override_token",
        request=SupervisorOverrideRequestSerializer,
        responses={200: OpenApiTypes.OBJECT},
    )
    def post(self, request: Request) -> Response:
        serializer = SupervisorOverrideRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        branch_id = get_current_branch_id()
        branch = Branch.objects.filter(pk=branch_id).first() or tenant_selectors.list_branches_for_user(
            request.user
        ).first()
        token, supervisor = services.issue_supervisor_override_token(
            requested_by=request.user,
            branch=branch,  # type: ignore[arg-type]
            supervisor_username=serializer.validated_data["username"],
            supervisor_pin=serializer.validated_data["pin"],
            capability_code=serializer.validated_data["capability"],
            reason=serializer.validated_data["reason"],
            ip_address=get_client_ip(request),
        )
        return Response(
            {
                "override_token": token,
                "expires_in": settings.AUTH_OVERRIDE_TOKEN_TTL_SECONDS,
                "approved_by": {
                    "id": str(supervisor.public_id),
                    "username": supervisor.username,
                    "full_name": supervisor.full_name,
                },
            }
        )


class DeviceListView(APIView):
    permission_classes = [IsAuthenticated, HasCapability.require("accounts.enroll_device")]
    serializer_class = RegisteredDeviceSerializer

    @extend_schema(operation_id="devices_list", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        branch_uuid = request.query_params.get("branch_id")
        devices = selectors.list_registered_devices(branch_public_id=branch_uuid)
        return Response({"devices": RegisteredDeviceSerializer(devices, many=True).data})


class DeviceEnrollView(APIView):
    permission_classes = [IsAuthenticated, HasCapability.require("accounts.enroll_device")]
    serializer_class = DeviceEnrollSerializer

    @extend_schema(
        operation_id="devices_enroll",
        request=DeviceEnrollSerializer,
        responses={201: OpenApiTypes.OBJECT},
    )
    def post(self, request: Request) -> Response:
        serializer = DeviceEnrollSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        device, raw_secret = services.enroll_registered_device(
            actor=request.user,
            register_public_id=str(serializer.validated_data["register_id"]),
            device_name=serializer.validated_data["device_name"],
            user_agent=request.META.get("HTTP_USER_AGENT", ""),
        )
        response = Response(
            {
                "device": RegisteredDeviceSerializer(device).data,
                "device_uuid": str(device.device_uuid),
            },
            status=status.HTTP_201_CREATED,
        )
        response.set_cookie(
            key=settings.DEVICE_COOKIE_NAME,
            value=f"{device.device_uuid}.{raw_secret}",
            max_age=5 * 365 * 86400,
            httponly=True,
            secure=settings.COOKIE_SECURE,
            samesite="Lax",
            path="/",
        )
        return response


class DeviceRevokeView(APIView):
    permission_classes = [IsAuthenticated, HasCapability.require("accounts.enroll_device")]
    serializer_class = RegisteredDeviceSerializer

    @extend_schema(
        operation_id="devices_revoke",
        request=OpenApiTypes.OBJECT,
        responses={200: RegisteredDeviceSerializer},
    )
    def post(self, request: Request, public_id: UUID) -> Response:
        device = selectors.get_device_by_public_id(public_id)
        reason = str(request.data.get("reason", ""))
        revoked = services.revoke_registered_device(actor=request.user, device=device, reason=reason)
        return Response({"device": RegisteredDeviceSerializer(revoked).data})


class StaffUserListCreateView(APIView):
    permission_classes = [IsAuthenticated, HasCapability.require("accounts.manage_users_roles")]
    serializer_class = StaffUserSerializer

    @extend_schema(operation_id="users_list", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        users = selectors.list_users_for_current_tenant()
        return Response({"users": StaffUserSerializer(users, many=True).data})

    @extend_schema(
        operation_id="users_create",
        request=StaffUserCreateSerializer,
        responses={201: StaffUserSerializer},
    )
    def post(self, request: Request) -> Response:
        serializer = StaffUserCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        created = services.create_staff_user(actor=request.user, data=serializer.validated_data)
        refreshed = selectors.get_user_in_current_tenant(created.public_id)
        return Response({"user": StaffUserSerializer(refreshed).data}, status=status.HTTP_201_CREATED)


class StaffUserDetailView(APIView):
    permission_classes = [IsAuthenticated, HasCapability.require("accounts.manage_users_roles")]
    serializer_class = StaffUserSerializer

    @extend_schema(operation_id="users_retrieve", responses={200: StaffUserSerializer})
    def get(self, request: Request, public_id: UUID) -> Response:
        target = selectors.get_user_in_current_tenant(public_id)
        return Response({"user": StaffUserSerializer(target).data})

    @extend_schema(
        operation_id="users_partial_update",
        request=StaffUserUpdateSerializer,
        responses={200: StaffUserSerializer},
    )
    def patch(self, request: Request, public_id: UUID) -> Response:
        target = selectors.get_user_in_current_tenant(public_id)
        serializer = StaffUserUpdateSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated = services.update_staff_user(
            actor=request.user,
            target_user=target,
            updates=serializer.validated_data,
        )
        refreshed = selectors.get_user_in_current_tenant(updated.public_id)
        return Response({"user": StaffUserSerializer(refreshed).data})


class StaffUserUnlockAccountView(APIView):
    permission_classes = [IsAuthenticated, HasCapability.require("accounts.manage_users_roles")]
    serializer_class = StaffUserSerializer

    @extend_schema(operation_id="users_unlock_account", request=None, responses={200: StaffUserSerializer})
    def post(self, request: Request, public_id: UUID) -> Response:
        target = selectors.get_user_in_current_tenant(public_id)
        unlocked = services.clear_user_lockout(actor=request.user, target_user=target)
        return Response({"user": StaffUserSerializer(unlocked).data})


class RoleListCreateView(APIView):
    permission_classes = [IsAuthenticated]
    serializer_class = RoleSerializer

    @extend_schema(operation_id="roles_list", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        roles = selectors.list_roles_for_current_tenant()
        return Response({"roles": RoleSerializer(roles, many=True).data})

    @extend_schema(operation_id="roles_create", request=RoleWriteSerializer, responses={201: RoleSerializer})
    def post(self, request: Request) -> Response:
        HasCapability.require("accounts.manage_users_roles")().has_permission(request, self)
        serializer = RoleWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        role = services.save_role_permissions(
            actor=request.user,
            name=serializer.validated_data["name"],
            description=serializer.validated_data["description"],
            capability_codes=serializer.validated_data["capabilities"],
        )
        refreshed = selectors.get_role_by_public_id(role.public_id)
        return Response({"role": RoleSerializer(refreshed).data}, status=status.HTTP_201_CREATED)


class RoleDetailView(APIView):
    permission_classes = [IsAuthenticated, HasCapability.require("accounts.manage_users_roles")]
    serializer_class = RoleSerializer

    @extend_schema(operation_id="roles_partial_update", request=RoleWriteSerializer, responses={200: RoleSerializer})
    def patch(self, request: Request, public_id: UUID) -> Response:
        role = selectors.get_role_by_public_id(public_id)
        serializer = RoleWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        updated = services.save_role_permissions(
            actor=request.user,
            name=serializer.validated_data["name"],
            description=serializer.validated_data["description"],
            capability_codes=serializer.validated_data["capabilities"],
            role=role,
        )
        refreshed = selectors.get_role_by_public_id(updated.public_id)
        return Response({"role": RoleSerializer(refreshed).data})


class PermissionCatalogView(APIView):
    permission_classes = [IsAuthenticated]
    serializer_class = PermissionSerializer

    @extend_schema(operation_id="permissions_list", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        services.sync_permission_catalog()
        perms = selectors.list_permissions()
        return Response({"permissions": PermissionSerializer(perms, many=True).data})


class AuditLogListView(APIView):
    permission_classes = [IsAuthenticated, HasCapability.require("accounts.view_audit_logs")]
    serializer_class = AuditLogSerializer

    @extend_schema(operation_id="audit_logs_list", responses={200: AuditLogSerializer(many=True)})
    def get(self, request: Request) -> Response:
        qs = selectors.list_audit_logs(
            action=request.query_params.get("action"),
            entity_type=request.query_params.get("entity_type"),
            actor_public_id=request.query_params.get("actor_id"),
            branch_public_id=request.query_params.get("branch_id"),
        )
        paginator = TillPageNumberPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        return paginator.get_paginated_response(AuditLogSerializer(page, many=True).data)
