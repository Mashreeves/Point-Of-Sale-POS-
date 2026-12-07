"""
Standards-compliant HS256 JWT encoding/decoding and opaque secret hashing.
Uses Python standard library `hmac`, `hashlib`, `secrets` — zero external JWT package attack surface.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
import uuid
from typing import Any, Optional

from django.conf import settings

from backend.common.exceptions import AuthenticationDomainError


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode((segment + padding).encode("ascii"))


def hash_opaque_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_opaque_secret(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def encode_jwt(claims: dict[str, Any], *, ttl_seconds: int) -> str:
    now = int(time.time())
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "iss": "till-pos",
        "iat": now,
        "exp": now + ttl_seconds,
        "jti": uuid.uuid4().hex,
        **claims,
    }
    h_seg = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p_seg = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h_seg}.{p_seg}".encode("ascii")
    sig = hmac.new(settings.SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{h_seg}.{p_seg}.{_b64url_encode(sig)}"


def decode_jwt(token: str, *, expected_type: str = "access") -> dict[str, Any]:
    parts = (token or "").strip().split(".")
    if len(parts) != 3:
        raise AuthenticationDomainError(
            "Invalid session token.",
            how_to_fix="Sign in again to start a fresh session.",
        )
    h_seg, p_seg, s_seg = parts
    signing_input = f"{h_seg}.{p_seg}".encode("ascii")
    expected_sig = hmac.new(settings.SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256).digest()
    try:
        actual_sig = _b64url_decode(s_seg)
        header = json.loads(_b64url_decode(h_seg).decode("utf-8"))
        payload = json.loads(_b64url_decode(p_seg).decode("utf-8"))
    except Exception as exc:
        raise AuthenticationDomainError("Malformed session token.") from exc

    if header.get("alg") != "HS256" or not hmac.compare_digest(expected_sig, actual_sig):
        raise AuthenticationDomainError("Session signature check failed.")

    now = int(time.time())
    if int(payload.get("exp", 0)) < now:
        raise AuthenticationDomainError(
            "Your session token has expired.",
            code="TOKEN_EXPIRED",
            how_to_fix="Refresh your session or sign in again.",
        )

    if payload.get("typ") != expected_type:
        raise AuthenticationDomainError("Unexpected token type.")

    return payload


def issue_access_token(
    *,
    user_id: int,
    user_public_id: str,
    tenant_id: Optional[int],
    branch_id: Optional[int],
    device_id: Optional[int] = None,
) -> tuple[str, int]:
    ttl_seconds = int(getattr(settings, "JWT_ACCESS_TTL_MINUTES", 15)) * 60
    token = encode_jwt(
        {
            "typ": "access",
            "sub": str(user_public_id),
            "uid": user_id,
            "tid": tenant_id,
            "bid": branch_id,
            "did": device_id,
        },
        ttl_seconds=ttl_seconds,
    )
    return token, ttl_seconds
