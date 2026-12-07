"""
Domain exception hierarchy and plain-language DRF exception handler.
Every API error states clearly what went wrong and how to fix it.
"""
from __future__ import annotations

from typing import Any, Optional

from django.core.exceptions import ObjectDoesNotExist, PermissionDenied as DjangoPermissionDenied
from django.core.exceptions import ValidationError as DjangoValidationError
from django.http import Http404
from rest_framework import status
from rest_framework.exceptions import (
    AuthenticationFailed,
    NotAuthenticated,
    NotFound,
    ParseError,
    PermissionDenied,
    Throttled,
    ValidationError,
)
from rest_framework.response import Response

from backend.common.context import get_current_request_id


class DomainError(Exception):
    default_code = "DOMAIN_ERROR"
    default_status = status.HTTP_400_BAD_REQUEST

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        how_to_fix: str = "Check the details you entered and try again.",
        status_code: Optional[int] = None,
        field_errors: Optional[dict[str, Any]] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code or self.default_code
        self.how_to_fix = how_to_fix
        self.status_code = status_code or self.default_status
        self.field_errors = field_errors or {}


class TenantContextRequiredError(DomainError):
    default_code = "TENANT_CONTEXT_REQUIRED"
    default_status = status.HTTP_403_FORBIDDEN


class TenantScopeViolationError(DomainError):
    default_code = "RESOURCE_NOT_FOUND"
    # Return 404 rather than 403 on cross-tenant lookups so IDs cannot be enumerated.
    default_status = status.HTTP_404_NOT_FOUND


class ImmutableRecordError(DomainError):
    default_code = "IMMUTABLE_LEDGER_RECORD"
    default_status = status.HTTP_409_CONFLICT


class AuthenticationDomainError(DomainError):
    default_code = "AUTHENTICATION_FAILED"
    default_status = status.HTTP_401_UNAUTHORIZED


class AccountLockedDomainError(DomainError):
    default_code = "ACCOUNT_LOCKED"
    default_status = status.HTTP_423_LOCKED


class PermissionDeniedDomainError(DomainError):
    default_code = "PERMISSION_DENIED"
    default_status = status.HTTP_403_FORBIDDEN


class ResourceNotFoundDomainError(DomainError):
    default_code = "RESOURCE_NOT_FOUND"
    default_status = status.HTTP_404_NOT_FOUND


class ConflictDomainError(DomainError):
    default_code = "CONFLICT"
    default_status = status.HTTP_409_CONFLICT


def _flatten_validation_detail(detail: Any) -> tuple[str, dict[str, Any]]:
    if isinstance(detail, dict):
        fields: dict[str, Any] = {}
        first_msg = "Some fields need your attention."
        for key, val in detail.items():
            if isinstance(val, list) and val:
                msg = str(val[0])
                fields[str(key)] = [str(v) for v in val]
            else:
                msg = str(val)
                fields[str(key)] = [msg]
            if first_msg == "Some fields need your attention.":
                first_msg = msg if key == "non_field_errors" else f"{key}: {msg}"
        return first_msg, fields
    if isinstance(detail, list) and detail:
        return str(detail[0]), {}
    return str(detail), {}


def till_exception_handler(exc: Exception, context: dict[str, Any]) -> Optional[Response]:
    request_id = get_current_request_id()

    if isinstance(exc, DomainError):
        return Response(
            {
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                    "how_to_fix": exc.how_to_fix,
                    "field_errors": exc.field_errors,
                    "request_id": request_id,
                }
            },
            status=exc.status_code,
        )

    if isinstance(exc, DjangoValidationError):
        field_errors = exc.message_dict if hasattr(exc, "message_dict") else {}
        first_msg = exc.messages[0] if exc.messages else "Invalid input."
        return Response(
            {
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": first_msg,
                    "how_to_fix": "Review the highlighted fields and try again.",
                    "field_errors": field_errors,
                    "request_id": request_id,
                }
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    if isinstance(exc, (Http404, ObjectDoesNotExist, NotFound)):
        return Response(
            {
                "error": {
                    "code": "RESOURCE_NOT_FOUND",
                    "message": "The requested record could not be found in your business.",
                    "how_to_fix": "Refresh the list and verify you selected an active branch and item.",
                    "field_errors": {},
                    "request_id": request_id,
                }
            },
            status=status.HTTP_404_NOT_FOUND,
        )

    if isinstance(exc, (NotAuthenticated, AuthenticationFailed)):
        return Response(
            {
                "error": {
                    "code": "AUTHENTICATION_REQUIRED",
                    "message": str(exc.detail) if hasattr(exc, "detail") else "Your session has expired.",
                    "how_to_fix": "Sign in again or enter your PIN to continue.",
                    "field_errors": {},
                    "request_id": request_id,
                }
            },
            status=status.HTTP_401_UNAUTHORIZED,
        )

    if isinstance(exc, (PermissionDenied, DjangoPermissionDenied)):
        msg = str(exc.detail) if hasattr(exc, "detail") else "You do not have permission for this action."
        return Response(
            {
                "error": {
                    "code": "PERMISSION_DENIED",
                    "message": msg,
                    "how_to_fix": "Ask a supervisor or business owner to approve this action or grant access.",
                    "field_errors": {},
                    "request_id": request_id,
                }
            },
            status=status.HTTP_403_FORBIDDEN,
        )

    if isinstance(exc, ValidationError):
        msg, field_errors = _flatten_validation_detail(exc.detail)
        return Response(
            {
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": msg,
                    "how_to_fix": "Correct the highlighted fields and submit again.",
                    "field_errors": field_errors,
                    "request_id": request_id,
                }
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    if isinstance(exc, ParseError):
        return Response(
            {
                "error": {
                    "code": "INVALID_PAYLOAD",
                    "message": "The request data could not be read.",
                    "how_to_fix": "Check your input format and try again.",
                    "field_errors": {},
                    "request_id": request_id,
                }
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    if isinstance(exc, Throttled):
        wait_sec = int(exc.wait or 60)
        return Response(
            {
                "error": {
                    "code": "RATE_LIMITED",
                    "message": f"Too many attempts in a short time. Please wait {wait_sec} seconds.",
                    "how_to_fix": "Pause briefly before retrying.",
                    "field_errors": {},
                    "request_id": request_id,
                }
            },
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )

    from rest_framework.views import exception_handler as drf_default_exception_handler

    response = drf_default_exception_handler(exc, context)
    if response is not None:
        return Response(
            {
                "error": {
                    "code": "API_ERROR",
                    "message": "The request could not be completed.",
                    "how_to_fix": "Try again or contact your system administrator with the request ID.",
                    "field_errors": {},
                    "request_id": request_id,
                }
            },
            status=response.status_code,
        )
    return None
