from __future__ import annotations

import pytest
from sqlalchemy.ext.asyncio import create_async_engine

from backend.config import Settings
from backend.db import _normalize_database_url
from backend.models import AgentLog, AgentState, Base, StateCacheEntry, Task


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


def test_neon_ssl_url_uses_asyncpg_ssl_argument_and_drops_unsupported_channel_binding() -> None:
    normalized = _normalize_database_url(
        "postgresql://user:pass@ep-cool.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
    )

    assert normalized.startswith("postgresql+asyncpg://")
    assert "ssl=require" in normalized
    assert "sslmode" not in normalized
    assert "channel_binding" not in normalized

    engine = create_async_engine(normalized)
    try:
        _, connect_kwargs = engine.sync_engine.dialect.create_connect_args(engine.sync_engine.url)
    finally:
        engine.sync_engine.dispose()

    assert connect_kwargs["ssl"] == "require"
    assert "sslmode" not in connect_kwargs
    assert "channel_binding" not in connect_kwargs


def test_backend_models_are_isolated_from_shared_public_tables() -> None:
    assert set(Base.metadata.tables) == {
        "cybersarah_backend_tasks",
        "cybersarah_backend_agent_logs",
        "cybersarah_backend_agent_state",
        "cybersarah_backend_state_cache",
    }
    foreign_key = next(iter(AgentLog.__table__.c.task_id.foreign_keys))
    assert foreign_key.target_fullname == f"{Task.__tablename__}.id"
    assert AgentState.__tablename__ == "cybersarah_backend_agent_state"
    assert StateCacheEntry.__tablename__ == "cybersarah_backend_state_cache"
