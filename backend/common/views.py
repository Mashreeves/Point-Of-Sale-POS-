"""
Health check endpoint and same-origin static frontend file serving for dev & cPanel Passenger.
On a VPS, Nginx serves `/frontend` directly before hitting Gunicorn; on cPanel or local
`manage.py runserver`, Django serves the ES-module frontend seamlessly from `/frontend`.
"""
from __future__ import annotations

import mimetypes
from pathlib import Path

from django.conf import settings
from django.db import connection
from django.http import FileResponse, Http404, HttpRequest, HttpResponse
from django.utils import timezone
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")


class HealthCheckView(APIView):
    authentication_classes: list[type] = []
    permission_classes = [AllowAny]

    @extend_schema(operation_id="system_health_check", responses={200: OpenApiTypes.OBJECT, 503: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        db_ok = False
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                row = cursor.fetchone()
                db_ok = bool(row and row[0] == 1)
        except Exception:
            db_ok = False

        http_status = 200 if db_ok else 503
        return Response(
            {
                "status": "ok" if db_ok else "degraded",
                "service": "till-pos-api",
                "api_version": "v1",
                "database": "connected" if db_ok else "unreachable",
                "timestamp": timezone.now().isoformat(),
            },
            status=http_status,
        )


def serve_frontend_asset(request: HttpRequest, asset_path: str = "index.html") -> HttpResponse:
    frontend_root: Path = Path(settings.FRONTEND_ROOT).resolve()
    rel = asset_path.lstrip("/") or "index.html"
    candidate = (frontend_root / rel).resolve()

    if not str(candidate).startswith(str(frontend_root)):
        raise Http404("Invalid path.")

    if candidate.is_dir():
        candidate = candidate / "index.html"

    if not candidate.is_file():
        raise Http404("Asset not found.")

    content_type, _ = mimetypes.guess_type(str(candidate))
    response = FileResponse(candidate.open("rb"), content_type=content_type or "application/octet-stream")
    if candidate.name == "sw.js":
        response["Cache-Control"] = "no-cache, must-revalidate"
        response["Service-Worker-Allowed"] = "/"
    return response
