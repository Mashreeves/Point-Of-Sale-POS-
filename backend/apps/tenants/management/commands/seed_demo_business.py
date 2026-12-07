"""
Idempotent command to provision or update a local demo business for development & smoke testing.
Never runs automatically in production unless explicitly invoked by an administrator.
"""
from django.core.management.base import BaseCommand, CommandParser

from backend.apps.accounts.models import Role, User, UserBranchAssignment
from backend.apps.accounts.services import provision_tenant_with_owner, seed_default_roles_for_tenant
from backend.apps.tenants.models import Branch, BusinessType, Register, Tenant
from backend.common.context import tenant_context


class Command(BaseCommand):
    help = "Seed a demo East African business (Simba Mart) with Owner, Manager, Supervisor, and Cashier accounts."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--slug", default="simba-mart", help="Business slug.")
        parser.add_argument("--name", default="Simba Mart Nakuru", help="Business display name.")
        parser.add_argument(
            "--business-type",
            default=BusinessType.RETAIL,
            choices=BusinessType.values,
            help="Primary business type preset.",
        )
        parser.add_argument("--owner-password", default="TillOwner#2026!", help="Initial owner password.")

    def handle(self, *args: object, **options: object) -> None:
        slug = str(options["slug"]).strip().lower()
        name = str(options["name"]).strip()
        btype = str(options["business_type"])
        owner_pwd = str(options["owner_password"])

        existing = Tenant.objects.filter(slug=slug).first()
        if existing is None:
            tenant, main_branch, register, owner = provision_tenant_with_owner(
                business_name=name,
                slug=slug,
                business_type=btype,
                owner_username="owner",
                owner_full_name="Miriam Wanjiku",
                owner_password=owner_pwd,
                owner_pin="1234",
                main_branch_name="Nakuru CBD Branch",
                main_branch_code="NKR-01",
                kra_pin="P051234567Z",
                address="Kenyatta Avenue, Nakuru",
                phone="0712345678",
            )
        else:
            tenant = existing
            seed_default_roles_for_tenant(tenant)
            with tenant_context(tenant.id):
                main_branch = Branch.objects.filter(is_main=True).first() or Branch.objects.first()  # type: ignore[assignment]
                register = Register.objects.filter(branch=main_branch).first()  # type: ignore[assignment]
                owner = User.objects.filter(tenant=tenant, username="owner").first()  # type: ignore[assignment]

        with tenant_context(tenant.id, branch_id=main_branch.id, user_id=owner.id):
            west_branch, _ = Branch.objects.get_or_create(
                tenant=tenant,
                code="NVS-02",
                defaults={
                    "name": "Naivasha Highway Branch",
                    "address": "Biashara Street, Naivasha",
                    "phone": "0722987654",
                    "timezone": "Africa/Nairobi",
                    "is_main": False,
                    "is_active": True,
                },
            )
            Register.objects.get_or_create(
                tenant=tenant,
                branch=west_branch,
                code="TILL-01",
                defaults={"name": "Till 01 - Counter", "receipt_prefix": "NVS"},
            )

            mgr_role = Role.objects.get(code="branch_manager")
            sup_role = Role.objects.get(code="supervisor")
            cashier_role = Role.objects.get(code="cashier")

            for uname, fname, role, pin, pwd in [
                ("manager", "David Kamau", mgr_role, "2345", "TillManager#2026!"),
                ("supervisor", "Amina Hassan", sup_role, "4567", "TillSuper#2026!"),
                ("cashier", "Grace Otieno", cashier_role, "3456", "TillCashier#2026!"),
            ]:
                staff = User.objects.filter(tenant=tenant, username=uname).first()
                if staff is None:
                    staff = User.objects.create_user(
                        username=uname,
                        password=pwd,
                        pin=pin,
                        tenant=tenant,
                        full_name=fname,
                        primary_role=role,
                        all_branches=(uname == "manager"),
                        is_active=True,
                    )
                    UserBranchAssignment.objects.get_or_create(
                        tenant=tenant,
                        user=staff,
                        branch=main_branch,
                    )

        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded '{tenant.name}' (slug='{tenant.slug}', type={tenant.business_type}, register={register.code}). "
                "Demo staff: owner (PIN 1234), manager (PIN 2345), supervisor (PIN 4567), cashier (PIN 3456)."
            )
        )
