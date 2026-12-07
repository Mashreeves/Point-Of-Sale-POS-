"""
Security headers, request correlation ID, strict CORS allowlist, and
automatic `ContextVar` cleanup on every HTTP request.
"""
from __future__ import annotations

import uuid
from typing import Callable

from django.conf import settings
from django.http import HttpRequest, HttpResponse

from backend.common.context import reset_context, set_context


def get_client_ip(request: HttpRequest) -> str:
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return str(request.META.get("REMOTE_ADDR", ""))[:64]


class RequestIDAndSecurityHeadersMiddleware:
    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        incoming_id = request.headers.get("X-Request-ID", "").strip()
        request_id = incoming_id[:48] if incoming_id else f"req_{uuid.uuid4().hex[:16]}"
        request.request_id = request_id  # type: ignore[attr-defined]
        set_context(request_id=request_id, ip_address=get_client_ip(request))

        response = self.get_response(request)
        response["X-Request-ID"] = request_id
        response.setdefault("Referrer-Policy", getattr(settings, "REFERRER_POLICY", "strict-origin-when-cross-origin"))
        response.setdefault("Permissions-Policy", "camera=(self), usb=(self), geolocation=()")

        if request.path.startswith("/api/"):
            response["Cache-Control"] = "no-store"
        elif not request.path.startswith("/api/v1/docs"):
            response.setdefault(
                "Content-Security-Policy",
                "default-src 'self'; "
                "script-src 'self'; "
                "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
                "font-src 'self' https://fonts.gstatic.com data:; "
                "img-src 'self' data: blob:; "
                "connect-src 'self'; "
                "object-src 'none'; "
                "base-uri 'self'; "
                "frame-ancestors 'none'",
            )
        return response


class StrictCORSMiddleware:
    """Zero-dependency strict allowlist CORS handler."""

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        origin = request.headers.get("Origin")
        allowed = set(getattr(settings, "CORS_ALLOWED_ORIGINS", []))

        if request.method == "OPTIONS" and origin and origin in allowed:
            response = HttpResponse(status=204)
        else:
            response = self.get_response(request)

        if origin and origin in allowed:
            response["Access-Control-Allow-Origin"] = origin
            response["Access-Control-Allow-Credentials"] = "true"
            response["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
            response["Access-Control-Allow-Headers"] = (
                "Authorization, Content-Type, X-CSRFToken, X-Branch-ID, X-Device-ID, "
                "X-Override-Token, Idempotency-Key, X-Request-ID, Accept-Language"
            )
            response["Access-Control-Expose-Headers"] = "X-Request-ID"
            response["Vary"] = "Origin"
        return response


class TenantContextMiddleware:
    """
    Ensures request context is populated for Django session users (admin) and
    always cleared at the end of every HTTP request so worker threads never bleed context.
    """

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        try:
            user = getattr(request, "user", None)
            if user is not None and getattr(user, "is_authenticated", False):
                set_context(
                    tenant_id=getattr(user, "tenant_id", None),
                    user_id=user.pk,
                )
            return self.get_response(request)
        finally:
            reset_context()
