from django.urls import path

from backend.apps.tenants import views

app_name = "tenants"

urlpatterns = [
    path("tenant/profile/", views.TenantProfileView.as_view(), name="tenant-profile"),
    path("tenant/settings/", views.BusinessSettingsView.as_view(), name="tenant-settings"),
    path("branches/", views.BranchListCreateView.as_view(), name="branch-list"),
    path("branches/<uuid:public_id>/", views.BranchDetailView.as_view(), name="branch-detail"),
    path("registers/", views.RegisterListCreateView.as_view(), name="register-list"),
    path("registers/<uuid:public_id>/", views.RegisterDetailView.as_view(), name="register-detail"),
]
