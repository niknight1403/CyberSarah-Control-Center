from __future__ import annotations

from collections.abc import AsyncGenerator
from pathlib import Path

from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from .config import Settings


def _normalize_database_url(database_url: str) -> str:
    value = database_url.strip()
    if value.startswith("postgres://"):
        value = "postgresql+asyncpg://" + value[len("postgres://") :]
    elif value.startswith("postgresql://"):
        value = "postgresql+asyncpg://" + value[len("postgresql://") :]

    try:
        url = make_url(value)
    except Exception:
        return value

    if url.get_backend_name() == "postgresql" and url.get_driver_name() == "psycopg2":
        url = url.set(drivername="postgresql+asyncpg")

    if url.get_backend_name() != "sqlite":
        if url.get_driver_name() == "asyncpg":
            # SQLAlchemy forwards URL query keys as asyncpg.connect kwargs.
            # asyncpg accepts ssl=require but not sslmode/channel_binding kwargs.
            query = dict(url.query)
            sslmode = query.pop("sslmode", None)
            if sslmode is not None:
                query.setdefault("ssl", sslmode)
            query.pop("channel_binding", None)
            if query != dict(url.query):
                url = url.set(query=query)
        return url.render_as_string(hide_password=False)

    db_name = url.database
    if not db_name or db_name == ":memory:":
        return url.render_as_string(hide_password=False)

    path = Path(db_name)
    if not path.is_absolute():
        path = (Path.cwd() / path).resolve()
    path.parent.mkdir(parents=True, exist_ok=True)

    url = url.set(database=str(path))
    return url.render_as_string(hide_password=False)


def build_engine(settings: Settings):
    database_url = _normalize_database_url(settings.database_url)
    if not database_url.startswith("sqlite"):
        return create_async_engine(
            database_url,
            echo=False,
            future=True,
            pool_size=2,
            max_overflow=0,
            pool_pre_ping=True,
        )
    return create_async_engine(database_url, echo=False, future=True)


def build_sessionmaker(engine):
    return async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


async def get_sessionmaker(settings: Settings) -> AsyncGenerator[AsyncSession, None]:
    engine = build_engine(settings)
    maker = build_sessionmaker(engine)
    try:
        async with maker() as session:
            yield session
    finally:
        await engine.dispose()
