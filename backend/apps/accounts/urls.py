from django.urls import path

from backend.apps.accounts import views

app_name = "accounts"

urlpatterns = [
    # Authentication & Session Lifecycle
    path("auth/device-status/", views.DeviceStatusView.as_view(), name="auth-device-status"),
    path("auth/login/", views.PasswordLoginView.as_view(), name="auth-login"),
    path("auth/pin-login/", views.PinLoginView.as_view(), name="auth-pin-login"),
    path("auth/refresh/", views.RefreshTokenView.as_view(), name="auth-refresh"),
    path("auth/logout/", views.LogoutView.as_view(), name="auth-logout"),
    path("auth/me/", views.MeView.as_view(), name="auth-me"),
    path("auth/unlock/", views.UnlockView.as_view(), name="auth-unlock"),
    path("auth/override-token/", views.SupervisorOverrideTokenView.as_view(), name="auth-override-token"),
    # Registered Till Devices
    path("devices/", views.DeviceListView.as_view(), name="device-list"),
    path("devices/enroll/", views.DeviceEnrollView.as_view(), name="device-enroll"),
    path("devices/<uuid:public_id>/revoke/", views.DeviceRevokeView.as_view(), name="device-revoke"),
    # Staff Users, Roles & Permissions
    path("users/", views.StaffUserListCreateView.as_view(), name="user-list"),
    path("users/<uuid:public_id>/", views.StaffUserDetailView.as_view(), name="user-detail"),
    path("users/<uuid:public_id>/unlock/", views.StaffUserUnlockAccountView.as_view(), name="user-unlock"),
    path("roles/", views.RoleListCreateView.as_view(), name="role-list"),
    path("roles/<uuid:public_id>/", views.RoleDetailView.as_view(), name="role-detail"),
    path("permissions/", views.PermissionCatalogView.as_view(), name="permission-catalog"),
    # Security & Financial Audit Log
    path("audit-logs/", views.AuditLogListView.as_view(), name="audit-log-list"),
]
