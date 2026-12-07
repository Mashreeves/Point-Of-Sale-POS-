"""Shared pytest fixtures creating two isolated multi-branch businesses."""
from __future__ import annotations

import pytest
from rest_framework.test import APIClient

from backend.apps.accounts.models import Role, User, UserBranchAssignment
from backend.apps.accounts.services import provision_tenant_with_owner
from backend.apps.tenants.models import BusinessType
from backend.common.context import tenant_context


@pytest.fixture
def two_businesses(db):
    tenant_a, branch_a, reg_a, owner_a = provision_tenant_with_owner(
        business_name="Simba Mart Ltd",
        slug="simba-mart",
        business_type=BusinessType.RETAIL,
        owner_username="owner",
        owner_full_name="Miriam Simba",
        owner_password="SimbaPassword#2026!",
        owner_pin="1234",
        main_branch_name="Nakuru Main",
        main_branch_code="MAIN",
    )
    with tenant_context(tenant_a.id, branch_a.id, user_id=owner_a.id):
        cashier_role_a = Role.objects.get(code="cashier")
        supervisor_role_a = Role.objects.get(code="supervisor")
        cashier_a = User.objects.create_user(
            username="cashier",
            password="CashierPassword#2026!",
            pin="3456",
            tenant=tenant_a,
            full_name="Grace Cashier",
            primary_role=cashier_role_a,
            all_branches=False,
        )
        UserBranchAssignment.objects.create(tenant=tenant_a, user=cashier_a, branch=branch_a)

        supervisor_a = User.objects.create_user(
            username="supervisor",
            password="SuperPassword#2026!",
            pin="4567",
            tenant=tenant_a,
            full_name="Amina Supervisor",
            primary_role=supervisor_role_a,
            all_branches=False,
        )
        UserBranchAssignment.objects.create(tenant=tenant_a, user=supervisor_a, branch=branch_a)

    tenant_b, branch_b, reg_b, owner_b = provision_tenant_with_owner(
        business_name="Neema Pharmacy Ltd",
        slug="neema-pharmacy",
        business_type=BusinessType.PHARMACY,
        owner_username="owner",  # Identical username in Tenant B!
        owner_full_name="Dr. Joseph Neema",
        owner_password="NeemaPassword#2026!",
        owner_pin="9999",
        main_branch_name="Mombasa Main",
        main_branch_code="MAIN",  # Identical branch code in Tenant B!
    )

    return {
        "a": {
            "tenant": tenant_a,
            "branch": branch_a,
            "register": reg_a,
            "owner": owner_a,
            "cashier": cashier_a,
            "supervisor": supervisor_a,
        },
        "b": {
            "tenant": tenant_b,
            "branch": branch_b,
            "register": reg_b,
            "owner": owner_b,
        },
    }


@pytest.fixture
def api_client() -> APIClient:
    return APIClient()
