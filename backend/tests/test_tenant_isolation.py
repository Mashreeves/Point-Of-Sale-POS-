"""
Rule 1 Proofs: Multi-tenant and branch isolation at ORM, Model, and HTTP API layers.
"""
from __future__ import annotations

import pytest

from backend.apps.accounts.models import AuditLog, RegisteredDevice, Role
from backend.apps.accounts.tokens import issue_access_token
from backend.apps.tenants.models import Branch, Register
from backend.common.context import reset_context, tenant_context
from backend.common.exceptions import (
    ImmutableRecordError,
    TenantContextRequiredError,
    TenantScopeViolationError,
)


@pytest.mark.isolation
def test_unscoped_orm_queries_are_blocked_by_default(two_businesses):
    reset_context()
    for model in (Branch, Register, Role, RegisteredDevice, AuditLog):
        with pytest.raises(TenantContextRequiredError):
            list(model.objects.all())


@pytest.mark.isolation
def test_orm_queries_return_only_active_tenant_records(two_businesses):
    biz_a = two_businesses["a"]
    biz_b = two_businesses["b"]

    with tenant_context(biz_a["tenant"].id):
        branches_a = list(Branch.objects.all())
        assert len(branches_a) == 1
        assert branches_a[0].tenant_id == biz_a["tenant"].id

    with tenant_context(biz_b["tenant"].id):
        branches_b = list(Branch.objects.all())
        assert len(branches_b) == 1
        assert branches_b[0].tenant_id == biz_b["tenant"].id
        assert branches_b[0].id != branches_a[0].id


@pytest.mark.isolation
def test_cross_tenant_save_and_tenant_id_mutation_are_blocked(two_businesses):
    biz_a = two_businesses["a"]
    biz_b = two_businesses["b"]

    # Saving a Branch for Tenant B while inside Tenant A context is rejected
    with tenant_context(biz_a["tenant"].id):
        with pytest.raises(TenantScopeViolationError):
            Branch.objects.create(tenant=biz_b["tenant"], code="LEAK", name="Leak Branch")

    # Mutating tenant_id on an existing record is blocked as immutable
    branch_a = biz_a["branch"]
    with tenant_context(biz_b["tenant"].id):
        branch_a.tenant = biz_b["tenant"]
        with pytest.raises(ImmutableRecordError):
            branch_a.save()


@pytest.mark.isolation
def test_api_endpoints_never_leak_or_acknowledge_other_tenant_uuids(api_client, two_businesses):
    biz_a = two_businesses["a"]
    biz_b = two_businesses["b"]

    token_a, _ = issue_access_token(
        user_id=biz_a["owner"].id,
        user_public_id=str(biz_a["owner"].public_id),
        tenant_id=biz_a["tenant"].id,
        branch_id=biz_a["branch"].id,
    )
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {token_a}")

    # Branch list shows only Tenant A
    res_branches = api_client.get("/api/v1/branches/")
    assert res_branches.status_code == 200
    ids = {b["id"] for b in res_branches.json()["branches"]}
    assert str(biz_a["branch"].public_id) in ids
    assert str(biz_b["branch"].public_id) not in ids

    # Probing Tenant B's branch UUID returns 404 (not 403) so attackers cannot confirm existence
    res_probe_branch = api_client.get(f"/api/v1/branches/{biz_b['branch'].public_id}/")
    assert res_probe_branch.status_code == 404

    # Probing Tenant B's owner UUID in /api/v1/users/<uuid>/ returns 404
    res_probe_user = api_client.get(f"/api/v1/users/{biz_b['owner'].public_id}/")
    assert res_probe_user.status_code == 404
    res_patch_user = api_client.patch(
        f"/api/v1/users/{biz_b['owner'].public_id}/",
        {"is_active": False},
        format="json",
    )
    assert res_patch_user.status_code == 404

    # Attempting to switch X-Branch-ID header to Tenant B's branch is denied
    res_spoof_header = api_client.get(
        "/api/v1/tenant/profile/",
        HTTP_X_BRANCH_ID=str(biz_b["branch"].public_id),
    )
    assert res_spoof_header.status_code == 403
