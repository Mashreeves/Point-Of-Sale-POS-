"""
Rule 3 & Rule 6 Proofs:
- Argon2id password & PIN hashing
- Password login, refresh rotation & replay detection
- Registered-device-only PIN login & revocation
- 5-attempt lockout & manager unlock
- RBAC + PBAC capabilities, overrides, Supervisor PIN tokens, and Last-Owner protection
- Append-only SHA-256 hash-chained AuditLog verification
"""
from __future__ import annotations

import pytest

from backend.apps.accounts.audit import verify_tenant_audit_chain
from backend.apps.accounts.models import AuditLog, Permission, UserPermissionOverride
from backend.apps.accounts.services import verify_supervisor_override_token
from backend.apps.accounts.tokens import issue_access_token
from backend.common.context import tenant_context
from backend.common.exceptions import ImmutableRecordError


@pytest.mark.security
def test_argon2id_used_for_passwords_and_pins(two_businesses):
    owner = two_businesses["a"]["owner"]
    assert owner.password.startswith("argon2$argon2id$")
    assert owner.pin_hash.startswith("argon2$argon2id$")
    assert "1234" not in owner.pin_hash


@pytest.mark.security
def test_password_login_refresh_rotation_and_replay_detection(api_client, two_businesses):
    res = api_client.post(
        "/api/v1/auth/login/",
        {
            "business_slug": "simba-mart",
            "username": "owner",
            "password": "SimbaPassword#2026!",
        },
        format="json",
    )
    assert res.status_code == 200
    data = res.json()
    assert data["access_token"]
    assert data["tenant"]["slug"] == "simba-mart"
    assert "accounts.manage_users_roles" in data["capabilities"]
    first_refresh_cookie = res.cookies["till_refresh"].value
    assert first_refresh_cookie

    # First refresh rotates token cleanly
    res_rot = api_client.post("/api/v1/auth/refresh/", {}, format="json")
    assert res_rot.status_code == 200
    second_refresh_cookie = res_rot.cookies["till_refresh"].value
    assert second_refresh_cookie != first_refresh_cookie

    # Replaying the already-used first refresh cookie triggers theft detection and revokes the family!
    api_client.cookies["till_refresh"] = first_refresh_cookie
    res_replay = api_client.post("/api/v1/auth/refresh/", {}, format="json")
    assert res_replay.status_code == 401

    # Now even the second refresh cookie is revoked!
    api_client.cookies["till_refresh"] = second_refresh_cookie
    res_after_theft = api_client.post("/api/v1/auth/refresh/", {}, format="json")
    assert res_after_theft.status_code == 401


@pytest.mark.security
def test_pin_login_requires_registered_device_and_blocks_after_revocation(api_client, two_businesses):
    biz_a = two_businesses["a"]

    # 1. Unenrolled browser attempting cashier PIN login is strictly blocked
    res_blocked = api_client.post(
        "/api/v1/auth/pin-login/",
        {"username": "cashier", "pin": "3456"},
        format="json",
    )
    assert res_blocked.status_code == 403
    assert res_blocked.json()["error"]["code"] == "DEVICE_NOT_ENROLLED"

    # 2. Owner enrolls the device
    owner_token, _ = issue_access_token(
        user_id=biz_a["owner"].id,
        user_public_id=str(biz_a["owner"].public_id),
        tenant_id=biz_a["tenant"].id,
        branch_id=biz_a["branch"].id,
    )
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {owner_token}")
    res_enroll = api_client.post(
        "/api/v1/devices/enroll/",
        {"register_id": str(biz_a["register"].public_id), "device_name": "Counter 1 Touch"},
        format="json",
    )
    assert res_enroll.status_code == 201
    device_id = res_enroll.json()["device"]["id"]
    device_uuid = res_enroll.json()["device_uuid"]

    # 3. Cashier can now sign in with 4-digit PIN on this enrolled browser!
    api_client.credentials()  # Clear Owner Bearer token; keep enrolled device cookie
    res_pin_ok = api_client.post(
        "/api/v1/auth/pin-login/",
        {"username": "cashier", "pin": "3456"},
        format="json",
        HTTP_X_DEVICE_ID=device_uuid,
    )
    assert res_pin_ok.status_code == 200
    assert res_pin_ok.json()["user"]["username"] == "cashier"

    # 4. Owner revokes the device -> PIN login immediately fails again
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {owner_token}")
    res_revoke = api_client.post(f"/api/v1/devices/{device_id}/revoke/", {"reason": "Lost tablet"}, format="json")
    assert res_revoke.status_code == 200

    api_client.credentials()
    res_after_revoke = api_client.post(
        "/api/v1/auth/pin-login/",
        {"username": "cashier", "pin": "3456"},
        format="json",
        HTTP_X_DEVICE_ID=device_uuid,
    )
    assert res_after_revoke.status_code == 403


@pytest.mark.security
def test_account_lockout_after_five_failures_and_owner_unlock(api_client, two_businesses):
    biz_a = two_businesses["a"]

    for attempt in range(5):
        res = api_client.post(
            "/api/v1/auth/login/",
            {
                "business_slug": "simba-mart",
                "username": "cashier",
                "password": "WrongPassword!",
            },
            format="json",
        )
        assert res.status_code == 401

    # 6th attempt even with the CORRECT password returns 423 Locked!
    res_locked = api_client.post(
        "/api/v1/auth/login/",
        {
            "business_slug": "simba-mart",
            "username": "cashier",
            "password": "CashierPassword#2026!",
        },
        format="json",
    )
    assert res_locked.status_code == 423
    assert res_locked.json()["error"]["code"] == "ACCOUNT_LOCKED"

    # Owner clears lockout
    owner_token, _ = issue_access_token(
        user_id=biz_a["owner"].id,
        user_public_id=str(biz_a["owner"].public_id),
        tenant_id=biz_a["tenant"].id,
        branch_id=biz_a["branch"].id,
    )
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {owner_token}")
    res_clear = api_client.post(f"/api/v1/users/{biz_a['cashier'].public_id}/unlock/", {}, format="json")
    assert res_clear.status_code == 200

    # Cashier can now sign in
    api_client.credentials()
    res_ok = api_client.post(
        "/api/v1/auth/login/",
        {
            "business_slug": "simba-mart",
            "username": "cashier",
            "password": "CashierPassword#2026!",
        },
        format="json",
    )
    assert res_ok.status_code == 200


@pytest.mark.security
def test_rbac_pbac_overrides_supervisor_tokens_and_last_owner_protection(api_client, two_businesses):
    biz_a = two_businesses["a"]
    cashier = biz_a["cashier"]
    supervisor = biz_a["supervisor"]
    owner = biz_a["owner"]

    cashier_token, _ = issue_access_token(
        user_id=cashier.id,
        user_public_id=str(cashier.public_id),
        tenant_id=biz_a["tenant"].id,
        branch_id=biz_a["branch"].id,
    )
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {cashier_token}")

    # Cashier cannot access Users, Audit Logs, or PATCH Settings
    assert api_client.get("/api/v1/users/").status_code == 403
    assert api_client.get("/api/v1/audit-logs/").status_code == 403
    assert api_client.patch("/api/v1/tenant/settings/", {"vat_enabled": True}, format="json").status_code == 403

    # Cashier cannot approve their own `sales.void` override
    res_self_override = api_client.post(
        "/api/v1/auth/override-token/",
        {"username": "cashier", "pin": "3456", "capability": "sales.void", "reason": "Mistake"},
        format="json",
    )
    assert res_self_override.status_code == 403

    # Supervisor PIN successfully issues a single-purpose `sales.void` override token
    res_sup_override = api_client.post(
        "/api/v1/auth/override-token/",
        {"username": "supervisor", "pin": "4567", "capability": "sales.void", "reason": "Customer cancelled"},
        format="json",
    )
    assert res_sup_override.status_code == 200
    override_token = res_sup_override.json()["override_token"]
    approver_id = verify_supervisor_override_token(
        raw_token=override_token,
        tenant_id=biz_a["tenant"].id,
        branch_id=biz_a["branch"].id,
        required_capability="sales.void",
    )
    assert approver_id == supervisor.id

    # UserPermissionOverride(DENY) strips a capability even when granted by role
    with tenant_context(biz_a["tenant"].id):
        void_perm = Permission.objects.get(code="sales.void")
        UserPermissionOverride.objects.create(
            tenant=biz_a["tenant"],
            user=supervisor,
            permission=void_perm,
            effect=UserPermissionOverride.Effect.DENY,
        )
        supervisor.clear_capability_cache()
        assert not supervisor.has_capability("sales.void", branch_id=biz_a["branch"].id)

    # Last active Owner cannot be deactivated or demoted
    owner_token, _ = issue_access_token(
        user_id=owner.id,
        user_public_id=str(owner.public_id),
        tenant_id=biz_a["tenant"].id,
        branch_id=biz_a["branch"].id,
    )
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {owner_token}")
    cashier_role_uuid = str(cashier.primary_role.public_id)
    res_demote_last_owner = api_client.patch(
        f"/api/v1/users/{owner.public_id}/",
        {"role_id": cashier_role_uuid},
        format="json",
    )
    assert res_demote_last_owner.status_code == 400
    assert res_demote_last_owner.json()["error"]["code"] == "LAST_OWNER_PROTECTED"


@pytest.mark.security
def test_audit_log_immutability_and_hash_chain_verification(two_businesses):
    tenant = two_businesses["a"]["tenant"]
    with tenant_context(tenant.id):
        entry = AuditLog.objects.first()
        assert entry is not None

        # Instance update and delete are blocked
        entry.reason = "Tampered"
        with pytest.raises(ImmutableRecordError):
            entry.save()
        with pytest.raises(ImmutableRecordError):
            entry.delete()

        # Bulk queryset update and delete are blocked
        with pytest.raises(ImmutableRecordError):
            AuditLog.objects.update(reason="Bulk tamper")
        with pytest.raises(ImmutableRecordError):
            AuditLog.objects.all().delete()

    intact, broken_id = verify_tenant_audit_chain(tenant.id)
    assert intact is True
    assert broken_id is None
