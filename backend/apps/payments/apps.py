from django.apps import AppConfig


class PaymentsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "backend.apps.payments"
    label = "payments"
    verbose_name = "Payments, Shifts & M-Pesa"
