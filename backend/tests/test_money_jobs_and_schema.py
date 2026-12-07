"""
Rule 2, Rule 7, Rule 9 Proofs:
- Zero-float money & VAT math
- PII log redaction filter
- Atomic sequence allocation
- MySQL 8 `SKIP LOCKED` background job worker
- OpenAPI 3.0 schema & query-count budget (no N+1)
"""
from __future__ import annotations

from decimal import Decimal

import pytest

from backend.apps.accounts.models import Role, User, UserBranchAssignment
from backend.apps.accounts.tokens import issue_access_token
from backend.apps.tenants.services import allocate_next_sequence
from backend.common.context import tenant_context
from backend.common.jobs import drain_pending_jobs, enqueue_job, register_job_handler
from backend.common.logging import scrub_text
from backend.common.money import compute_tax_breakdown, round_cash_amount, to_money


def test_money_rejects_floats_and_computes_exact_vat_and_cash_rounding():
    with pytest.raises(TypeError):
        to_money(19.99)  # type: ignore[arg-type]

    inc = compute_tax_breakdown("116.00", "16.000", tax_inclusive=True)
    assert inc.net_amount == Decimal("100.00")
    assert inc.tax_amount == Decimal("16.00")
    assert inc.gross_amount == Decimal("116.00")

    exc = compute_tax_breakdown("100.00", "16.000", tax_inclusive=False)
    assert exc.net_amount == Decimal("100.00")
    assert exc.tax_amount == Decimal("16.00")
    assert exc.gross_amount == Decimal("116.00")

    rounded, adj = round_cash_amount("124.60", "1.00")
    assert rounded == Decimal("125.00")
    assert adj == Decimal("0.40")


def test_pii_and_secret_log_redaction():
    dirty = "STK push phone=0712345678 pin=1234 password='MySecretPassword' token: abcdef123"
    clean = scrub_text(dirty)
    assert "0712345678" not in clean
    assert "0712****78" in clean
    assert "1234" not in clean
    assert "MySecretPassword" not in clean
    assert "abcdef123" not in clean


def test_atomic_sequence_allocation_and_background_job_queue(two_businesses):
    biz_a = two_businesses["a"]
    with tenant_context(biz_a["tenant"].id, biz_a["branch"].id):
        n1, code1 = allocate_next_sequence(
            branch=biz_a["branch"],
            register=biz_a["register"],
            sequence_type="RECEIPT",
            fiscal_year=2026,
        )
        n2, code2 = allocate_next_sequence(
            branch=biz_a["branch"],
            register=biz_a["register"],
            sequence_type="RECEIPT",
            fiscal_year=2026,
        )
        assert (n1, n2) == (1, 2)
        assert code1.endswith("-000001")
        assert code2.endswith("-000002")

    executed: list[int] = []

    @register_job_handler("phase1.test_echo")
    def _handle(payload):
        executed.append(payload["x"])

    enqueue_job("phase1.test_echo", {"x": 42}, tenant_id=biz_a["tenant"].id, idempotency_key="echo-42")
    enqueue_job("phase1.test_echo", {"x": 42}, tenant_id=biz_a["tenant"].id, idempotency_key="echo-42")
    processed = drain_pending_jobs(max_runtime_seconds=5)
    assert processed == 1
    assert executed == [42]


@pytest.mark.performance
def test_health_openapi_schema_and_users_no_n_plus_one_queries(
    api_client, two_businesses, django_assert_max_num_queries
):
    biz_a = two_businesses["a"]

    # Health check
    res_health = api_client.get("/api/v1/health/")
    assert res_health.status_code == 200
    assert res_health.json()["database"] == "connected"

    # Seed 15 additional staff users to prove constant query count (no N+1)
    with tenant_context(biz_a["tenant"].id, biz_a["branch"].id):
        cashier_role = Role.objects.get(code="cashier")
        for idx in range(15):
            u = User.objects.create_user(
                username=f"staff_{idx}",
                pin="1111",
                tenant=biz_a["tenant"],
                full_name=f"Staff Member {idx}",
                primary_role=cashier_role,
            )
            UserBranchAssignment.objects.create(tenant=biz_a["tenant"], user=u, branch=biz_a["branch"])

    owner_token, _ = issue_access_token(
        user_id=biz_a["owner"].id,
        user_public_id=str(biz_a["owner"].public_id),
        tenant_id=biz_a["tenant"].id,
        branch_id=biz_a["branch"].id,
    )
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {owner_token}")

    # Auth + user capability prefetch + users list + branch_assignments prefetch <= 7 queries even for 18 users!
    with django_assert_max_num_queries(7):
        res_users = api_client.get("/api/v1/users/")
        assert res_users.status_code == 200
        assert len(res_users.json()["users"]) == 18

    # OpenAPI 3.0 schema endpoint
    res_schema = api_client.get("/api/v1/schema/?format=json")
    assert res_schema.status_code == 200
    schema = res_schema.json()
    assert schema["openapi"].startswith("3.")
    assert "/api/v1/auth/login/" in schema["paths"]
