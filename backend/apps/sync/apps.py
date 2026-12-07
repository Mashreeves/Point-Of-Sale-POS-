from django.apps import AppConfig


class SyncConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "backend.apps.sync"
    label = "sync"
    verbose_name = "Offline Sync & Conflict Resolution"
