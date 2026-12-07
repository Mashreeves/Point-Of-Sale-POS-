"""
Minimal, dependency-free `.env` loader and typed environment readers.
Environment variables already set in the OS process always take precedence over `.env`.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from django.core.exceptions import ImproperlyConfigured

_LOADED = False


def load_dotenv(dotenv_path: Path) -> None:
    global _LOADED
    if _LOADED or not dotenv_path.exists():
        _LOADED = True
        return
    for raw_line in dotenv_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value
    _LOADED = True


def get_env(key: str, default: Optional[str] = None, *, required: bool = False) -> str:
    val = os.environ.get(key, default)
    if required and (val is None or val == ""):
        raise ImproperlyConfigured(
            f"Missing required environment variable '{key}'. Configure it in your environment or .env file."
        )
    return val if val is not None else ""


def get_bool(key: str, default: bool = False) -> bool:
    raw = os.environ.get(key)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def get_int(key: str, default: int = 0) -> int:
    raw = os.environ.get(key)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw.strip())
    except ValueError as exc:
        raise ImproperlyConfigured(f"Environment variable '{key}' must be an integer.") from exc


def get_list(key: str, default: Optional[list[str]] = None) -> list[str]:
    raw = os.environ.get(key)
    if raw is None or raw.strip() == "":
        return list(default or [])
    return [item.strip() for item in raw.split(",") if item.strip()]
