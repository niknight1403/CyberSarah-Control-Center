from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.app import create_app
from backend.auth import verify_owner_session
from backend.config import Settings


def _segment(value: object) -> str:
    raw = json.dumps(value, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _session_token(*, secret: str = "test-session-secret", owner: str = "owner-1", exp: int | None = None) -> str:
    header = _segment({"alg": "HS256", "typ": "JWT"})
    payload = _segment({"openId": owner, "appId": "test-app", "exp": exp or int(time.time()) + 60})
    signed = f"{header}.{payload}".encode("ascii")
    signature = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).digest()
    encoded_signature = base64.urlsafe_b64encode(signature).rstrip(b"=").decode("ascii")
    return f"{header}.{payload}.{encoded_signature}"


def test_owner_session_verifier_accepts_only_valid_owner_jwt() -> None:
    token = _session_token()
    assert verify_owner_session(token, secret="test-session-secret", owner_open_id="owner-1")
    assert not verify_owner_session(token, secret="wrong-secret", owner_open_id="owner-1")
    assert not verify_owner_session(token, secret="test-session-secret", owner_open_id="someone-else")
    assert not verify_owner_session(
        _session_token(exp=int(time.time()) - 1),
        secret="test-session-secret",
        owner_open_id="owner-1",
    )
    assert not verify_owner_session("not-a-jwt", secret="test-session-secret", owner_open_id="owner-1")


def test_http_api_rejects_missing_and_non_owner_tokens(tmp_path: object) -> None:
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path}/auth-test.db",
        jwt_secret="test-session-secret",
        owner_open_id="owner-1",
    )
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/agent/status").status_code == 401
        non_owner = _session_token(owner="other-user")
        assert client.get("/api/agent/status", headers={"Authorization": f"Bearer {non_owner}"}).status_code == 401
        owner = _session_token()
        assert client.get("/api/agent/status", headers={"Authorization": f"Bearer {owner}"}).status_code == 200
        assert client.get("/api/health").status_code == 200


def test_websocket_requires_owner_token_before_subscribing(tmp_path: object) -> None:
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path}/auth-ws-test.db",
        jwt_secret="test-session-secret",
        owner_open_id="owner-1",
    )
    with TestClient(create_app(settings)) as client:
        with pytest.raises(WebSocketDisconnect) as rejected:
            with client.websocket_connect("/ws/tasks"):
                pass
        assert rejected.value.code == 4401

        token = _session_token()
        with client.websocket_connect(
            "/ws/tasks", subprotocols=["cybersarah", f"auth.{token}"]
        ) as websocket:
            assert websocket.accepted_subprotocol == "cybersarah"
            websocket.send_text('{"action":"ping"}')
            assert json.loads(websocket.receive_text())["type"] == "pong"


def test_cors_preflight_allows_only_configured_app_origin(tmp_path: object) -> None:
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path}/auth-cors-test.db",
        allowed_origins=("https://app.example.test",),
    )
    with TestClient(create_app(settings)) as client:
        allowed = client.options(
            "/api/tasks",
            headers={
                "Origin": "https://app.example.test",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
        assert allowed.status_code == 200
        assert allowed.headers["access-control-allow-origin"] == "https://app.example.test"
        denied = client.options(
            "/api/tasks",
            headers={
                "Origin": "https://untrusted.example.test",
                "Access-Control-Request-Method": "POST",
            },
        )
        assert "access-control-allow-origin" not in denied.headers
