"""
Granular Role-Based + Permission-Based Access Control (RBAC + PBAC) DRF guard.
Rule 6: Check explicit capability codes (e.g. `accounts.manage_users`), never role names alone.
"""
from __future__ import annotations

from typing import Any

from rest_framework.permissions import BasePermission
from rest_framework.request import Request

from backend.common.context import get_current_branch_id
from backend.common.exceptions import PermissionDeniedDomainError


class HasCapability(BasePermission):
    """
    Usage on a DRF View:
        permission_classes = [IsAuthenticated, HasCapability.require("accounts.manage_users")]
    """

    required_capability: str = ""

    @classmethod
    def require(cls, capability_code: str) -> type["HasCapability"]:
        return type(
            f"HasCapability_{capability_code.replace('.', '_')}",
            (cls,),
            {"required_capability": capability_code},
        )

    def has_permission(self, request: Request, view: Any) -> bool:
        user = request.user
        if not user or not user.is_authenticated:
            return False
        cap = getattr(view, "required_capability", None) or self.required_capability
        if not cap:
            return True
        branch_id = get_current_branch_id()
        if user.has_capability(cap, branch_id=branch_id):
            return True
        raise PermissionDeniedDomainError(
            f"Your account lacks the '{cap}' permission needed for this action.",
            how_to_fix="Ask your business owner or branch manager to grant this capability or approve with a supervisor PIN.",
        )
