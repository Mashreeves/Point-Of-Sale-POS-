"""Thin DRF API views for Tenants, Settings, Branches, and Registers."""
from __future__ import annotations

from uuid import UUID

from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from backend.apps.tenants import selectors, services
from backend.apps.tenants.serializers import (
    BranchSerializer,
    BusinessSettingsSerializer,
    RegisterSerializer,
    TenantProfileSerializer,
)
from backend.common.permissions import HasCapability


class TenantProfileView(APIView):
    permission_classes = [IsAuthenticated]
    serializer_class = TenantProfileSerializer

    @extend_schema(operation_id="tenant_profile_retrieve", responses={200: TenantProfileSerializer})
    def get(self, request: Request) -> Response:
        tenant = selectors.get_current_tenant()
        return Response({"tenant": TenantProfileSerializer(tenant).data})

    @extend_schema(
        operation_id="tenant_profile_partial_update",
        request=TenantProfileSerializer,
        responses={200: TenantProfileSerializer},
    )
    def patch(self, request: Request) -> Response:
        HasCapability.require("tenants.manage_settings")().has_permission(request, self)
        tenant = selectors.get_current_tenant()
        serializer = TenantProfileSerializer(tenant, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated = services.update_tenant_profile(actor_id=request.user.id, updates=serializer.validated_data)
        return Response({"tenant": TenantProfileSerializer(updated).data})


class BusinessSettingsView(APIView):
    permission_classes = [IsAuthenticated]
    serializer_class = BusinessSettingsSerializer

    @extend_schema(operation_id="tenant_settings_retrieve", responses={200: BusinessSettingsSerializer})
    def get(self, request: Request) -> Response:
        branch_uuid = request.query_params.get("branch_id")
        branch = selectors.get_branch_by_public_id(branch_uuid) if branch_uuid else None
        settings_obj = selectors.get_effective_business_settings(branch=branch)
        return Response({"settings": BusinessSettingsSerializer(settings_obj).data})

    @extend_schema(
        operation_id="tenant_settings_partial_update",
        request=BusinessSettingsSerializer,
        responses={200: BusinessSettingsSerializer},
    )
    def patch(self, request: Request) -> Response:
        HasCapability.require("tenants.manage_settings")().has_permission(request, self)
        branch_uuid = request.query_params.get("branch_id")
        branch = selectors.get_branch_by_public_id(branch_uuid) if branch_uuid else None
        current = selectors.get_effective_business_settings(branch=branch)
        serializer = BusinessSettingsSerializer(current, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated = services.update_business_settings(
            actor_id=request.user.id,
            updates=serializer.validated_data,
            branch=branch,
        )
        return Response({"settings": BusinessSettingsSerializer(updated).data})


class BranchListCreateView(APIView):
    permission_classes = [IsAuthenticated]
    serializer_class = BranchSerializer

    @extend_schema(operation_id="branches_list", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        include_inactive = request.query_params.get("include_inactive") == "true" and request.user.has_capability(
            "tenants.manage_settings"
        )
        branches = selectors.list_branches_for_user(request.user, include_inactive=include_inactive)
        return Response({"branches": BranchSerializer(branches, many=True).data})

    @extend_schema(operation_id="branches_create", request=BranchSerializer, responses={201: BranchSerializer})
    def post(self, request: Request) -> Response:
        HasCapability.require("tenants.manage_settings")().has_permission(request, self)
        serializer = BranchSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        branch = services.create_branch(actor_id=request.user.id, data=serializer.validated_data)
        return Response({"branch": BranchSerializer(branch).data}, status=status.HTTP_201_CREATED)


class BranchDetailView(APIView):
    permission_classes = [IsAuthenticated]
    serializer_class = BranchSerializer

    @extend_schema(operation_id="branches_retrieve", responses={200: BranchSerializer})
    def get(self, request: Request, public_id: UUID) -> Response:
        branch = selectors.get_branch_by_public_id(public_id)
        return Response({"branch": BranchSerializer(branch).data})

    @extend_schema(operation_id="branches_partial_update", request=BranchSerializer, responses={200: BranchSerializer})
    def patch(self, request: Request, public_id: UUID) -> Response:
        HasCapability.require("tenants.manage_settings")().has_permission(request, self)
        branch = selectors.get_branch_by_public_id(public_id)
        serializer = BranchSerializer(branch, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated = services.update_branch(actor_id=request.user.id, branch=branch, updates=serializer.validated_data)
        return Response({"branch": BranchSerializer(updated).data})


class RegisterListCreateView(APIView):
    permission_classes = [IsAuthenticated]
    serializer_class = RegisterSerializer

    @extend_schema(operation_id="registers_list", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        branch_id = request.query_params.get("branch_id")
        include_inactive = request.query_params.get("include_inactive") == "true"
        registers = selectors.list_registers(branch_public_id=branch_id, include_inactive=include_inactive)
        return Response({"registers": RegisterSerializer(registers, many=True).data})

    @extend_schema(operation_id="registers_create", request=RegisterSerializer, responses={201: RegisterSerializer})
    def post(self, request: Request) -> Response:
        HasCapability.require("tenants.manage_settings")().has_permission(request, self)
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        branch_uuid = serializer.validated_data.get("branch_id") or request.headers.get("X-Branch-ID")
        branch = selectors.get_branch_by_public_id(branch_uuid)
        register = services.create_register(actor_id=request.user.id, branch=branch, data=serializer.validated_data)
        return Response({"register": RegisterSerializer(register).data}, status=status.HTTP_201_CREATED)


class RegisterDetailView(APIView):
    permission_classes = [IsAuthenticated, HasCapability.require("tenants.manage_settings")]
    serializer_class = RegisterSerializer

    @extend_schema(
        operation_id="registers_partial_update",
        request=RegisterSerializer,
        responses={200: RegisterSerializer},
    )
    def patch(self, request: Request, public_id: UUID) -> Response:
        register = selectors.get_register_by_public_id(public_id)
        serializer = RegisterSerializer(register, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated = services.update_register(
            actor_id=request.user.id,
            register=register,
            updates=serializer.validated_data,
        )
        return Response({"register": RegisterSerializer(updated).data})
