"""
Root URL routing for Till POS:
- `/api/v1/` versioned REST API + OpenAPI 3.0 schema (`/api/v1/schema/`) & Swagger UI (`/api/v1/docs/`)
- `/` same-origin ES-module frontend static serving for dev & cPanel Passenger
"""
from django.contrib import admin
from django.urls import include, path, re_path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from backend.common.views import HealthCheckView, serve_frontend_asset

api_v1_patterns = [
    path("health/", HealthCheckView.as_view(), name="health-check"),
    path("schema/", SpectacularAPIView.as_view(), name="openapi-schema"),
    path("docs/", SpectacularSwaggerView.as_view(url_name="openapi-schema"), name="openapi-docs"),
    # Phase 1 Active Domain Modules
    path("", include("backend.apps.accounts.urls")),
    path("", include("backend.apps.tenants.urls")),
    # Phase 2–8 Domain Modules
    path("catalog/", include("backend.apps.catalog.urls")),
    path("inventory/", include("backend.apps.inventory.urls")),
    path("purchasing/", include("backend.apps.purchasing.urls")),
    path("sales/", include("backend.apps.sales.urls")),
    path("payments/", include("backend.apps.payments.urls")),
    path("customers/", include("backend.apps.customers.urls")),
    path("hospitality/", include("backend.apps.hospitality.urls")),
    path("services/", include("backend.apps.services.urls")),
    path("pharmacy/", include("backend.apps.pharmacy.urls")),
    path("accounting/", include("backend.apps.accounting.urls")),
    path("reports/", include("backend.apps.reports.urls")),
    path("integrations/", include("backend.apps.integrations.urls")),
    path("sync/", include("backend.apps.sync.urls")),
]

urlpatterns = [
    path("django-admin/", admin.site.urls),
    path("api/v1/", include(api_v1_patterns)),
    # Frontend SPA & PWA entrypoints
    path("", serve_frontend_asset, {"asset_path": "index.html"}, name="frontend-root"),
    re_path(
        r"^(?P<asset_path>(?:index\.html|login\.html|customer-display\.html|manifest\.webmanifest|sw\.js|css/.+|js/.+|assets/.+))$",
        serve_frontend_asset,
        name="frontend-asset",
    ),
]
