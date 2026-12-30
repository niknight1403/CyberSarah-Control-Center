from __future__ import annotations

import pytest

from backend.config import Settings
from backend.db import _normalize_database_url


def test_reads_render_database_url_and_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CYBERSARAH_DATABASE_URL", raising=False)
    monkeypatch.setenv("DATABASE_URL", "postgresql://test_user:test_pass@example.invalid/test_db")
    monkeypatch.delenv("CYBERSARAH_SUPERAGENT_MODE", raising=False)
    monkeypatch.setenv("SUPERAGENT_MODE", "autonomous")

    settings = Settings()

    assert settings.database_url == "postgresql://test_user:test_pass@example.invalid/test_db"
    assert settings.superagent_mode == "autonomous"


def test_prefers_explicit_cybersarah_environment_names(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CYBERSARAH_DATABASE_URL", "sqlite+aiosqlite:///:memory:")
    monkeypatch.setenv("DATABASE_URL", "postgresql://unused.invalid/db")
    monkeypatch.setenv("CYBERSARAH_SUPERAGENT_MODE", "manual")
    monkeypatch.setenv("SUPERAGENT_MODE", "autonomous")

    settings = Settings()

    assert settings.database_url == "sqlite+aiosqlite:///:memory:"
    assert settings.superagent_mode == "manual"


def test_refuses_ephemeral_sqlite_in_render(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.delenv("CYBERSARAH_DATABASE_URL", raising=False)
    monkeypatch.delenv("DATABASE_URL", raising=False)

    with pytest.raises(ValueError, match="persistent DATABASE_URL"):
        Settings()


def test_normalizes_render_postgres_url_for_asyncpg() -> None:
    assert _normalize_database_url("postgresql://example.invalid/db") == (
        "postgresql+asyncpg://example.invalid/db"
    )
    assert _normalize_database_url("postgres://example.invalid/db") == (
        "postgresql+asyncpg://example.invalid/db"
    )
