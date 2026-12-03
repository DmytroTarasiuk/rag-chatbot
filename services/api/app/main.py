import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import get_settings
from .db import close_pool, ensure_pool, open_pool, pool
from .rag import models
from .routes import chat, console

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("api")


@asynccontextmanager
async def lifespan(_: FastAPI):
    await open_pool()
    await asyncio.to_thread(models.warm_up)
    yield
    await close_pool()


app = FastAPI(title="Groundwork RAG API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in get_settings().cors_origins.split(",")],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def _ensure_db(request, call_next):
    await ensure_pool()
    return await call_next(request)


app.include_router(chat.router)
app.include_router(console.router)


@app.get("/health")
async def health():
    async with pool().connection() as conn:
        await conn.execute("SELECT 1")
    return {"ok": True}
