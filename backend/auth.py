from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any


def _decode_segment(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def verify_owner_session(token: str, *, secret: str, owner_open_id: str, now: float | None = None) -> bool:
    """Verify the app's HS256 session JWT and require the configured owner."""
    if not token or not secret or not owner_open_id:
        return False
    parts = token.split(".")
    if len(parts) != 3:
        return False
    encoded_header, encoded_payload, encoded_signature = parts
    try:
        header = json.loads(_decode_segment(encoded_header))
        claims: Any = json.loads(_decode_segment(encoded_payload))
        signature = _decode_segment(encoded_signature)
    except (ValueError, TypeError, json.JSONDecodeError):
        return False
    if not isinstance(header, dict) or header.get("alg") != "HS256":
        return False
    if not isinstance(claims, dict):
        return False

    signed = f"{encoded_header}.{encoded_payload}".encode("ascii")
    expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).digest()
    if not hmac.compare_digest(signature, expected):
        return False

    expires_at = claims.get("exp")
    current_time = time.time() if now is None else now
    if isinstance(expires_at, bool) or not isinstance(expires_at, (int, float)) or expires_at <= current_time:
        return False
    not_before = claims.get("nbf")
    if isinstance(not_before, (int, float)) and not isinstance(not_before, bool) and not_before > current_time:
        return False
    return claims.get("openId") == owner_open_id
