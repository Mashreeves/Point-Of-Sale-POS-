"""Development settings for local workstation verification."""
from backend.config.env import get_bool, get_env
from backend.config.settings.base import *  # noqa: F401, F403

# Deterministic dev-only fallback secret if .env is not yet populated; prod requires env var strictly.
SECRET_KEY = get_env(
    "DJANGO_SECRET_KEY",
    "dev-only-insecure-till-pos-key-do-not-use-in-production-9f8e7d6c5b4a3210",
)
DEBUG = get_bool("DJANGO_DEBUG", True)
COOKIE_SECURE = False
