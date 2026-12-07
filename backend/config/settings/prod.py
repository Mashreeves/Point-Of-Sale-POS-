"""Production settings for VPS (Nginx + Gunicorn) and cPanel (Passenger/WSGI)."""
from django.core.exceptions import ImproperlyConfigured

from backend.config.env import get_bool, get_env
from backend.config.settings.base import *  # noqa: F401, F403

SECRET_KEY = get_env("DJANGO_SECRET_KEY", required=True)
if len(SECRET_KEY) < 32 or "replace-me" in SECRET_KEY or "dev-only" in SECRET_KEY:
    raise ImproperlyConfigured("DJANGO_SECRET_KEY in production must be a strong random key (>= 32 chars).")

DEBUG = False
if get_bool("DJANGO_DEBUG", False):
    raise ImproperlyConfigured("DJANGO_DEBUG must be False in production.")

COOKIE_SECURE = get_bool("COOKIE_SECURE", True)
SESSION_COOKIE_SECURE = COOKIE_SECURE
CSRF_COOKIE_SECURE = COOKIE_SECURE
SECURE_SSL_REDIRECT = get_bool("SECURE_SSL_REDIRECT", True)
SECURE_HSTS_SECONDS = 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
