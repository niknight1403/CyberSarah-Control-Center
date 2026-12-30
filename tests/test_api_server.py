from __future__ import annotations

from flask.testing import FlaskClient

from api_server import app


def test_admin_login_fails_closed_when_unconfigured(monkeypatch) -> None:
    monkeypatch.delenv("CYBERSARAH_ADMIN_EMAIL", raising=False)
    monkeypatch.delenv("CYBERSARAH_ADMIN_PASSWORD", raising=False)
    monkeypatch.delenv("CYBERSARAH_ADMIN_ACCESS_TOKEN", raising=False)
    client: FlaskClient = app.test_client()

    response = client.post("/api/auth/login", json={"email": "admin", "password": "guess"})

    assert response.status_code == 503
    assert response.json["status"] == "error"


def test_admin_login_uses_explicit_environment_credentials(monkeypatch) -> None:
    monkeypatch.setenv("CYBERSARAH_ADMIN_EMAIL", "admin@example.invalid")
    monkeypatch.setenv("CYBERSARAH_ADMIN_PASSWORD", "test-only-password")
    monkeypatch.setenv("CYBERSARAH_ADMIN_ACCESS_TOKEN", "test-only-token")
    client: FlaskClient = app.test_client()

    response = client.post(
        "/api/auth/login",
        json={"email": "admin@example.invalid", "password": "test-only-password"},
    )

    assert response.status_code == 200
    assert response.json["access_token"] == "test-only-token"
    assert client.post(
        "/api/auth/login", json={"email": "admin@example.invalid", "password": "wrong"}
    ).status_code == 401
