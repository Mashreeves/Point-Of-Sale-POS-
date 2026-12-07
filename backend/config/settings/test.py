"""Automated pytest suite settings."""
from backend.config.env import get_env
from backend.config.settings.base import *  # noqa: F401, F403

SECRET_KEY = get_env(
    "DJANGO_SECRET_KEY",
    "test-only-till-pos-secret-key-0123456789abcdef0123456789abcdef",
)
DEBUG = False
COOKIE_SECURE = False

# Keep Argon2 as primary hasher in tests (proves real Argon2id verification works),
# tuned with low memory cost for fast test execution without weakening algorithm coverage.
PASSWORD_HASHERS = [
    "backend.common.testing.FastArgon2PasswordHasher",
    "django.contrib.auth.hashers.Argon2PasswordHasher",
]
