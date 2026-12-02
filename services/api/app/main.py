import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import get_settings
from .db import close_pool, open_pool, pool
from .rag import models
from .routes import chat, console

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("api")


async def _cleanup_expired_sandboxes() -> None:
    while True:
        try:
            async with pool().connection() as conn:
                cur = await conn.execute(
                    "DELETE FROM workspaces WHERE is_sandbox AND expires_at < now() RETURNING id"
                )
                deleted = len(await cur.fetchall())
            if deleted:
                log.info("deleted %d expired sandbox workspaces", deleted)
        except Exception:  # noqa: BLE001 - keep the loop alive
            log.exception("sandbox cleanup failed")
        await asyncio.sleep(1800)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await open_pool()
    await asyncio.to_thread(models.warm_up)
    cleanup = asyncio.create_task(_cleanup_expired_sandboxes())
    yield
    cleanup.cancel()
    await close_pool()


app = FastAPI(title="Groundwork RAG API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in get_settings().cors_origins.split(",")],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(chat.router)
app.include_router(console.router)


@app.get("/health")
async def health():
    async with pool().connection() as conn:
        await conn.execute("SELECT 1")
    return {"ok": True}
