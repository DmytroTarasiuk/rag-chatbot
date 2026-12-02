"""Auth helpers, per-IP rate limiting and the global daily LLM spend cap."""

import hmac
import secrets
import time
from collections import defaultdict, deque

from fastapi import Header, HTTPException, Request

from .config import get_settings
from .db import pool


def new_token(prefix: str) -> str:
    return f"{prefix}_{secrets.token_urlsafe(24)}"


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    return forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")


class RateLimiter:
    """Sliding-window limiter, in memory. Good enough for a single-instance deployment."""

    def __init__(self) -> None:
        self.hits: dict[str, deque] = defaultdict(deque)

    def check(self, key: str, limit: int, window_s: int) -> None:
        now = time.monotonic()
        q = self.hits[key]
        while q and now - q[0] > window_s:
            q.popleft()
        if len(q) >= limit:
            raise HTTPException(429, "Too many requests. Please wait a minute and try again.")
        q.append(now)


limiter = RateLimiter()


async def require_admin(workspace_id: str, authorization: str = Header(default="")) -> dict:
    """Dependency: the bearer token must be the workspace's admin token."""
    token = authorization.removeprefix("Bearer ").strip()
    async with pool().connection() as conn:
        cur = await conn.execute(
            "SELECT id::text, name, bot_key, admin_token, is_sandbox, settings, expires_at "
            "FROM workspaces WHERE id::text = %s",
            (workspace_id,),
        )
        ws = await cur.fetchone()
    if not ws or not token or not hmac.compare_digest(ws["admin_token"], token):
        raise HTTPException(401, "Invalid workspace or admin token.")
    return ws


async def workspace_by_bot_key(bot_key: str) -> dict:
    async with pool().connection() as conn:
        cur = await conn.execute(
            "SELECT id::text, name, bot_key, settings FROM workspaces "
            "WHERE bot_key = %s AND (expires_at IS NULL OR expires_at > now())",
            (bot_key,),
        )
        ws = await cur.fetchone()
    if not ws:
        raise HTTPException(404, "Unknown or expired bot.")
    return ws


async def spent_today_usd() -> float:
    async with pool().connection() as conn:
        cur = await conn.execute(
            "SELECT coalesce(sum(cost_usd), 0) AS total FROM messages WHERE created_at >= date_trunc('day', now())"
        )
        row = await cur.fetchone()
    return float(row["total"])


async def check_budget() -> None:
    if await spent_today_usd() >= get_settings().daily_budget_usd:
        raise HTTPException(503, "The demo has reached its daily AI budget. Please come back tomorrow.")
