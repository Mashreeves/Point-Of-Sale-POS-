"""
Abstract base models enforcing multi-tenancy, branch isolation, public UUIDs,
append-only immutability, and the MySQL 8 `SKIP LOCKED` background job table.
"""
from __future__ import annotations

import uuid
from typing import Any

from django.db import models
from django.utils import timezone

from backend.common.context import get_current_branch_id, get_current_tenant_id
from backend.common.exceptions import (
    ImmutableRecordError,
    TenantContextRequiredError,
    TenantScopeViolationError,
)
from backend.common.managers import AppendOnlyTenantManager, TenantManager


class TimeStampedModel(models.Model):
    created_at = models.DateTimeField(default=timezone.now, editable=False, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class PublicUUIDModel(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False, db_index=True)

    class Meta:
        abstract = True


class TenantScopedModel(PublicUUIDModel, TimeStampedModel):
    tenant = models.ForeignKey(
        "tenants.Tenant",
        on_delete=models.PROTECT,
        related_name="%(app_label)s_%(class)s_set",
        db_index=True,
    )

    objects = TenantManager()
    unscoped_objects = models.Manager()

    class Meta:
        abstract = True

    def save(self, *args: Any, **kwargs: Any) -> None:
        ctx_tenant_id = get_current_tenant_id()
        if self.tenant_id is None:
            if ctx_tenant_id is None:
                raise TenantContextRequiredError(
                    f"Cannot save {self.__class__.__name__} without a tenant_id.",
                    how_to_fix="Ensure the request is authenticated to a business.",
                )
            self.tenant_id = ctx_tenant_id
        elif ctx_tenant_id is not None and self.tenant_id != ctx_tenant_id:
            raise TenantScopeViolationError(
                "Cross-tenant write blocked.",
                how_to_fix="Verify you are signed into the right business.",
            )

        if self.pk is not None:
            orig_tenant_id = (
                self.__class__.unscoped_objects.filter(pk=self.pk).values_list("tenant_id", flat=True).first()
            )
            if orig_tenant_id is not None and orig_tenant_id != self.tenant_id:
                raise ImmutableRecordError(
                    "Changing tenant ownership of an existing record is forbidden.",
                )
        super().save(*args, **kwargs)


class BranchScopedModel(TenantScopedModel):
    branch = models.ForeignKey(
        "tenants.Branch",
        on_delete=models.PROTECT,
        related_name="%(app_label)s_%(class)s_set",
        db_index=True,
    )

    class Meta:
        abstract = True

    def save(self, *args: Any, **kwargs: Any) -> None:
        if self.branch_id is None:
            ctx_branch_id = get_current_branch_id()
            if ctx_branch_id is not None:
                self.branch_id = ctx_branch_id
        if self.branch_id is not None and self.tenant_id is not None:
            if self.branch.tenant_id != self.tenant_id:
                raise TenantScopeViolationError(
                    "Branch does not belong to the active business.",
                    how_to_fix="Select a valid branch within your business.",
                )
        super().save(*args, **kwargs)


class AppendOnlyTenantModel(PublicUUIDModel):
    """
    Base class for immutable ledger entries (AuditLog, StockMovement, Payment,
    CashDrawerEvent, CustomerLedgerEntry, ControlledDrugRegister, JournalLine).
    """

    tenant = models.ForeignKey(
        "tenants.Tenant",
        on_delete=models.PROTECT,
        related_name="%(app_label)s_%(class)s_entries",
        db_index=True,
    )
    created_at = models.DateTimeField(default=timezone.now, editable=False, db_index=True)

    objects = AppendOnlyTenantManager()
    unscoped_objects = models.Manager()

    class Meta:
        abstract = True

    def save(self, *args: Any, **kwargs: Any) -> None:
        if self.pk is not None:
            raise ImmutableRecordError(
                f"{self.__class__.__name__} is an append-only record and cannot be edited after creation.",
                how_to_fix="Create a new reversal or adjustment record instead.",
            )
        ctx_tenant_id = get_current_tenant_id()
        if self.tenant_id is None:
            if ctx_tenant_id is None:
                raise TenantContextRequiredError(
                    f"Cannot append {self.__class__.__name__} without a tenant_id.",
                )
            self.tenant_id = ctx_tenant_id
        elif ctx_tenant_id is not None and self.tenant_id != ctx_tenant_id:
            raise TenantScopeViolationError("Cross-tenant ledger write blocked.")
        super().save(*args, **kwargs)

    def delete(self, *args: Any, **kwargs: Any) -> tuple[int, dict[str, int]]:
        raise ImmutableRecordError(
            f"{self.__class__.__name__} is an append-only record and cannot be deleted.",
            how_to_fix="Create a compensating reversal or adjustment record instead.",
        )


class BackgroundJob(TimeStampedModel):
    """
    Database-backed async queue table using MySQL 8 `SELECT ... FOR UPDATE SKIP LOCKED`.
    Runs identically on VPS and shared cPanel cron without Redis or Celery.
    """

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        RUNNING = "RUNNING", "Running"
        COMPLETED = "COMPLETED", "Completed"
        FAILED = "FAILED", "Failed"

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    tenant = models.ForeignKey(
        "tenants.Tenant",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="background_jobs",
    )
    queue = models.CharField(max_length=64, default="default", db_index=True)
    task_name = models.CharField(max_length=128, db_index=True)
    idempotency_key = models.CharField(max_length=128, null=True, blank=True, unique=True)
    payload = models.JSONField(default=dict)
    priority = models.SmallIntegerField(default=0)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PENDING, db_index=True)
    run_after = models.DateTimeField(default=timezone.now, db_index=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=5)
    locked_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    last_error = models.TextField(blank=True, default="")

    class Meta:
        db_table = "common_backgroundjob"
        indexes = [
            models.Index(fields=["status", "run_after", "-priority"], name="ix_bgjob_poll"),
        ]
