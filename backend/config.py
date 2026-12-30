from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Literal

_DEFAULT_DATABASE_URL = "sqlite+aiosqlite:///./cybersarah.db"
_DEFAULT_SUPERAGENT_MODE: Literal["manual", "autonomous"] = "manual"
_DEFAULT_HOST = "0.0.0.0"
_DEFAULT_PORT = 8000
_ALLOWED_HOSTS = {"0.0.0.0", "127.0.0.1", "localhost"}


def _first_env(*names: str, default: str) -> str:
    for name in names:
        value = os.getenv(name)
        if value:
            return value
    return default


def _normalize_host(value: str | None) -> str:
    host = (value or _DEFAULT_HOST).strip()
    if not host:
        return _DEFAULT_HOST
    normalized = host.lower()
    if normalized in _ALLOWED_HOSTS:
        return normalized
    return _DEFAULT_HOST


def _normalize_port(value: int | str | None) -> int:
    try:
        port = int(value if value is not None else _DEFAULT_PORT)
    except (TypeError, ValueError):
        return _DEFAULT_PORT
    if not 1 <= port <= 65535:
        return _DEFAULT_PORT
    return port


def _csv_env(name: str) -> tuple[str, ...]:
    return tuple(value.strip().rstrip("/") for value in os.getenv(name, "").split(",") if value.strip())


@dataclass(slots=True)
class Settings:
    host: str = field(default_factory=lambda: _first_env("CYBERSARAH_HOST", default=_DEFAULT_HOST))
    port: int = field(default_factory=lambda: _normalize_port(os.getenv("PORT", os.getenv("CYBERSARAH_PORT", _DEFAULT_PORT))))
    database_url: str = field(
        default_factory=lambda: _first_env(
            "CYBERSARAH_DATABASE_URL", "DATABASE_URL", default=_DEFAULT_DATABASE_URL
        )
    )
    superagent_mode: Literal["manual", "autonomous"] = field(
        default_factory=lambda: _first_env(
            "CYBERSARAH_SUPERAGENT_MODE", "SUPERAGENT_MODE", default=_DEFAULT_SUPERAGENT_MODE
        )
    )
    jwt_secret: str = field(default_factory=lambda: os.getenv("JWT_SECRET", ""))
    owner_open_id: str = field(default_factory=lambda: os.getenv("OWNER_OPEN_ID", ""))
    allowed_origins: tuple[str, ...] = field(default_factory=lambda: _csv_env("APP_ALLOWED_ORIGINS"))

    @property
    def auth_configured(self) -> bool:
        return bool(self.jwt_secret and self.owner_open_id)

    @property
    def auth_required(self) -> bool:
        return self.auth_configured or os.getenv("NODE_ENV", "").lower() == "production" or bool(os.getenv("RENDER"))

    def __post_init__(self) -> None:
        self.host = _normalize_host(self.host)
        self.port = _normalize_port(self.port)
        if not self.database_url:
            self.database_url = _DEFAULT_DATABASE_URL
        if self.database_url.startswith("sqlite") and (
            os.getenv("NODE_ENV", "").lower() == "production" or os.getenv("RENDER")
        ):
            raise ValueError("A persistent DATABASE_URL is required in production.")
        mode = str(self.superagent_mode).lower()
        if mode not in {"manual", "autonomous"}:
            self.superagent_mode = _DEFAULT_SUPERAGENT_MODE
        else:
            self.superagent_mode = mode  # type: ignore[assignment]
