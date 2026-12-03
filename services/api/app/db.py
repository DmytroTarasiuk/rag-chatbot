import asyncio
from pathlib import Path

from pgvector.psycopg import register_vector_async
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from .config import get_settings

_pool: AsyncConnectionPool | None = None
_open_lock = asyncio.Lock()


async def _configure(conn) -> None:
    await register_vector_async(conn)


async def open_pool() -> AsyncConnectionPool:
    global _pool
    settings = get_settings()
    # Create the extension before the pool registers the vector type on each connection.
    import psycopg

    async with await psycopg.AsyncConnection.connect(settings.database_url, autocommit=True) as conn:
        await conn.execute("CREATE EXTENSION IF NOT EXISTS vector")

    _pool = AsyncConnectionPool(
        settings.database_url,
        min_size=1,
        max_size=5,
        open=False,
        configure=_configure,
        kwargs={"row_factory": dict_row, "autocommit": True},
    )
    await _pool.open()
    await init_schema()
    return _pool


async def ensure_pool() -> None:
    """Open the pool on first use if the lifespan hook didn't run (e.g. some serverless previews)."""
    if _pool is None:
        async with _open_lock:
            if _pool is None:
                await open_pool()


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def pool() -> AsyncConnectionPool:
    assert _pool is not None, "database pool is not open"
    return _pool


async def init_schema() -> None:
    sql = (Path(__file__).parent / "schema.sql").read_text()
    sql = sql.replace("{EMBED_DIM}", str(get_settings().embed_dim))
    async with pool().connection() as conn:
        await conn.execute(sql)
