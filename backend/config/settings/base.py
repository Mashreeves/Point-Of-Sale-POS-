"""
Base Django settings for Till POS & Back-Office platform.
Target: Python 3.12+, Django 5.x, DRF, MySQL 8 (InnoDB, utf8mb4).
"""
from __future__ import annotations

from pathlib import Path

from backend.config.env import get_bool, get_env, get_int, get_list, load_dotenv

BASE_DIR = Path(__file__).resolve().parents[3]
load_dotenv(BASE_DIR / ".env")

DEBUG = get_bool("DJANGO_DEBUG", False)
ALLOWED_HOSTS = get_list("DJANGO_ALLOWED_HOSTS", ["127.0.0.1", "localhost"])

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # Third-party
    "rest_framework",
    "drf_spectacular",
    # Shared kernel
    "backend.common",
    # 15 Domain Modules
    "backend.apps.tenants",
    "backend.apps.accounts",
    "backend.apps.catalog",
    "backend.apps.inventory",
    "backend.apps.purchasing",
    "backend.apps.sales",
    "backend.apps.payments",
    "backend.apps.customers",
    "backend.apps.hospitality",
    "backend.apps.services",
    "backend.apps.pharmacy",
    "backend.apps.accounting",
    "backend.apps.reports",
    "backend.apps.integrations",
    "backend.apps.sync",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "backend.common.middleware.RequestIDAndSecurityHeadersMiddleware",
    "backend.common.middleware.StrictCORSMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.locale.LocaleMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "backend.common.middleware.TenantContextMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "backend.config.urls"
WSGI_APPLICATION = "backend.config.wsgi.application"
ASGI_APPLICATION = "backend.config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "frontend"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# SQLite 3 (WAL mode, IMMEDIATE write transactions, strict foreign keys)
_sqlite_path = get_env("SQLITE_DB_PATH", "db.sqlite3")
DATABASES = {
    "default": {
        "ENGINE": get_env("DB_ENGINE", "django.db.backends.sqlite3"),
        "NAME": str(Path(_sqlite_path) if Path(_sqlite_path).is_absolute() else (BASE_DIR / _sqlite_path)),
        "OPTIONS": {
            "timeout": 30,
            "transaction_mode": "IMMEDIATE",
            "init_command": (
                "PRAGMA journal_mode=WAL;"
                "PRAGMA synchronous=NORMAL;"
                "PRAGMA foreign_keys=ON;"
                "PRAGMA busy_timeout=30000;"
            ),
        },
    }
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "accounts.User"

# Argon2id primary password and PIN hashing
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# Internationalization (UTC storage, East Africa default presentation, English + Swahili)
LANGUAGE_CODE = "en"
LANGUAGES = [
    ("en", "English"),
    ("sw", "Kiswahili"),
]
TIME_ZONE = "UTC"
DEFAULT_BUSINESS_TIMEZONE = "Africa/Nairobi"
USE_I18N = True
USE_TZ = True

# Static & Media files (VPS Nginx & cPanel Passenger / WhiteNoise compatible)
STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
FRONTEND_ROOT = BASE_DIR / "frontend"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"

# Auth, JWT, Device Binding & Lockout Settings
JWT_ACCESS_TTL_MINUTES = get_int("JWT_ACCESS_TTL_MINUTES", 15)
JWT_REFRESH_TTL_HOURS = get_int("JWT_REFRESH_TTL_HOURS", 12)
AUTH_OVERRIDE_TOKEN_TTL_SECONDS = 120
AUTH_LOCKOUT_THRESHOLD = get_int("AUTH_LOCKOUT_THRESHOLD", 5)
AUTH_LOCKOUT_MINUTES = get_int("AUTH_LOCKOUT_MINUTES", 15)
ALLOW_TENANT_SELF_SIGNUP = get_bool("ALLOW_TENANT_SELF_SIGNUP", False)

REFRESH_COOKIE_NAME = "till_refresh"
DEVICE_COOKIE_NAME = "till_device"
COOKIE_SECURE = get_bool("COOKIE_SECURE", False)
CSRF_COOKIE_HTTPONLY = False  # Readable by same-origin JS fetch wrapper if needed
CSRF_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_TRUSTED_ORIGINS = get_list(
    "CSRF_TRUSTED_ORIGINS",
    ["http://127.0.0.1:8000", "http://localhost:8000"],
)
CORS_ALLOWED_ORIGINS = get_list(
    "CORS_ALLOWED_ORIGINS",
    ["http://127.0.0.1:8000", "http://localhost:8000"],
)

# Security headers
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
REFERRER_POLICY = "strict-origin-when-cross-origin"

# Django REST Framework
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "backend.apps.accounts.authentication.TillJWTAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    "EXCEPTION_HANDLER": "backend.common.exceptions.till_exception_handler",
    "DEFAULT_PAGINATION_CLASS": "backend.common.pagination.TillPageNumberPagination",
    "PAGE_SIZE": 50,
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "COERCE_DECIMAL_TO_STRING": True,
    "DEFAULT_RENDERER_CLASSES": [
        "rest_framework.renderers.JSONRenderer",
    ],
    "DEFAULT_PARSER_CLASSES": [
        "rest_framework.parsers.JSONParser",
        "rest_framework.parsers.MultiPartParser",
        "rest_framework.parsers.FormParser",
    ],
}

SPECTACULAR_SETTINGS = {
    "TITLE": "Till POS & Back-Office API",
    "DESCRIPTION": (
        "Multi-tenant, multi-branch Point-of-Sale and ERP-lite REST API (/api/v1/). "
        "All monetary fields use exact fixed-point decimal strings."
    ),
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "COMPONENT_SPLIT_REQUEST": True,
    "SCHEMA_PATH_PREFIX": r"/api/v1",
    "APPEND_COMPONENTS": {
        "securitySchemes": {
            "BearerAuth": {
                "type": "http",
                "scheme": "bearer",
                "bearerFormat": "JWT",
            }
        }
    },
    "SECURITY": [{"BearerAuth": []}],
}

# Logging with automatic PII and secret redaction
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {
        "redact_pii": {
            "()": "backend.common.logging.PIIRedactingFilter",
        },
    },
    "formatters": {
        "structured": {
            "format": "%(asctime)s %(levelname)s [%(name)s] %(message)s",
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "filters": ["redact_pii"],
            "formatter": "structured",
        },
    },
    "root": {
        "handlers": ["console"],
        "level": get_env("DJANGO_LOG_LEVEL", "INFO"),
    },
}
