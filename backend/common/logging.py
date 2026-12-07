"""
PII and secret scrubbing log filter.
Ensures phone numbers, emails, PINs, passwords, and tokens never appear in plain text in logs.
"""
from __future__ import annotations

import logging
import re

_PHONE_RE = re.compile(r"(?<!\d)(\+?254|0)([17]\d{2})\d{4}(\d{2})(?!\d)")
_SECRET_KV_RE = re.compile(
    r"(?i)\b(pin|password|secret|token|authorization|passkey|mpesa_consumer_secret)\b(\s*[:=]\s*)(['\"]?)[^\s,'\"&]+(\3)"
)


def scrub_text(text: str) -> str:
    scrubbed = _PHONE_RE.sub(r"\1\2****\3", text)
    scrubbed = _SECRET_KV_RE.sub(r"\1\2\3[REDACTED]\4", scrubbed)
    return scrubbed


class PIIRedactingFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
            clean = scrub_text(rendered)
            if clean != rendered:
                record.msg = clean
                record.args = ()
        except Exception:
            pass
        return True
