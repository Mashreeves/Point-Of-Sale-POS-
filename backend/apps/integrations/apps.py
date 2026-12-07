from django.apps import AppConfig


class IntegrationsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "backend.apps.integrations"
    label = "integrations"
    verbose_name = "eTIMS, Messaging & Webhooks"
