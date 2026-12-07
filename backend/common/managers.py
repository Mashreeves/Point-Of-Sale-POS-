"""
Automatic multi-tenant queryset and manager enforcement.
Rule 1: Every business-owned query is automatically scoped by `tenant_id` so data
can NEVER leak between businesses.
Rule 3: Append-only ledgers block queryset-level bulk `.update()` and `.delete()`.
"""
from __future__ import annotations

from django.db import models

from backend.common.context import get_current_tenant_id, is_tenant_scope_bypassed
from backend.common.exceptions import ImmutableRecordError, TenantContextRequiredError


class TenantQuerySet(models.QuerySet):
    def for_tenant(self, tenant_id: int) -> "TenantQuerySet":
        return self.filter(tenant_id=tenant_id)

    def for_branch(self, branch_id: int) -> "TenantQuerySet":
        return self.filter(branch_id=branch_id)


class TenantManager(models.Manager):
    def get_queryset(self) -> TenantQuerySet:
        qs = TenantQuerySet(self.model, using=self._db)
        if is_tenant_scope_bypassed():
            return qs
        tenant_id = get_current_tenant_id()
        if tenant_id is None:
            raise TenantContextRequiredError(
                f"Unscoped query attempted on tenant-owned model '{self.model.__name__}'.",
                how_to_fix="Authenticate within a business context or wrap system maintenance jobs in tenant_context().",
            )
        return qs.filter(tenant_id=tenant_id)

    def unscoped(self) -> TenantQuerySet:
        """Explicit escape hatch for platform maintenance or pre-auth lookups."""
        return TenantQuerySet(self.model, using=self._db)


class AppendOnlyTenantQuerySet(TenantQuerySet):
    def delete(self) -> tuple[int, dict[str, int]]:
        raise ImmutableRecordError(
            f"{self.model.__name__} records are append-only financial/audit entries and cannot be deleted.",
            how_to_fix="Record a compensating reversal, void, refund, or adjustment entry instead.",
        )

    def update(self, **kwargs: object) -> int:
        raise ImmutableRecordError(
            f"{self.model.__name__} records are append-only financial/audit entries and cannot be modified.",
            how_to_fix="Record a compensating reversal, void, refund, or adjustment entry instead.",
        )


class AppendOnlyTenantManager(TenantManager):
    def get_queryset(self) -> AppendOnlyTenantQuerySet:
        qs = AppendOnlyTenantQuerySet(self.model, using=self._db)
        if is_tenant_scope_bypassed():
            return qs
        tenant_id = get_current_tenant_id()
        if tenant_id is None:
            raise TenantContextRequiredError(
                f"Unscoped query attempted on ledger model '{self.model.__name__}'.",
                how_to_fix="Execute within an authenticated business context.",
            )
        return qs.filter(tenant_id=tenant_id)

    def unscoped(self) -> AppendOnlyTenantQuerySet:
        return AppendOnlyTenantQuerySet(self.model, using=self._db)
