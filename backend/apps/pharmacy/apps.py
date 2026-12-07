from django.apps import AppConfig


class PharmacyConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "backend.apps.pharmacy"
    label = "pharmacy"
    verbose_name = "Pharmacy, FEFO & Controlled Drugs"
