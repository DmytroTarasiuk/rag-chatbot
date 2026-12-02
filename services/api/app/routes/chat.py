"""Public endpoints used by the embeddable widget (authenticated by the public bot_key)."""

import json
import logging
import time

import anthropic
import httpx
from fastapi import APIRouter, BackgroundTasks, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, EmailStr, Field

from ..config import get_settings
from ..db import pool
from ..rag import generation
from ..rag.retrieval import retrieve
from ..security import check_budget, client_ip, limiter, workspace_by_bot_key

log = logging.getLogger(__name__)
router = APIRouter(prefix="/v1", tags=["chat"])


class ChatRequest(BaseModel):
    bot_key: str
    message: str = Field(min_length=1, max_length=2000)
    conversation_id: str | None = None


def sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@router.get("/bots/{bot_key}")
async def bot_config(bot_key: str):
    ws = await workspace_by_bot_key(bot_key)
    cfg = ws["settings"] or {}
    return {
        "name": ws["name"],
        "greeting": cfg.get("greeting", f"Hi! I'm the {ws['name']} assistant. Ask me anything about our docs."),
        "color": cfg.get("color", "#4f46e5"),
        "suggestions": cfg.get("suggestions", []),
    }


async def _load_history(conversation_id: str, workspace_id: str) -> list[dict] | None:
    async with pool().connection() as conn:
        cur = await conn.execute(
            "SELECT 1 FROM conversations WHERE id::text = %s AND workspace_id = %s", (conversation_id, workspace_id)
        )
        if not await cur.fetchone():
            return None
        cur = await conn.execute(
            "SELECT role, content FROM messages WHERE conversation_id = %s ORDER BY created_at", (conversation_id,)
        )
        return await cur.fetchall()


@router.post("/chat")
async def chat(req: ChatRequest, request: Request):
    s = get_settings()
    limiter.check(f"chat:{client_ip(request)}", s.rate_limit_per_minute, 60)
    ws = await workspace_by_bot_key(req.bot_key)
    await check_budget()

    history: list[dict] = []
    conversation_id = req.conversation_id
    if conversation_id:
        loaded = await _load_history(conversation_id, ws["id"])
        if loaded is None:
            conversation_id = None
        else:
            history = loaded
    if not conversation_id:
        async with pool().connection() as conn:
            cur = await conn.execute(
                "INSERT INTO conversations (workspace_id) VALUES (%s) RETURNING id::text", (ws["id"],)
            )
            conversation_id = (await cur.fetchone())["id"]

    question = req.message.strip()

    async def events():
        started = time.perf_counter()
        answer = generation.Answer()
        top_score: float | None = None
        grounded = True
        yield sse("meta", {"conversation_id": conversation_id})
        try:
            if generation.is_small_talk(question):
                answer.text = (
                    f"Hi! I'm the {ws['name']} assistant. What would you like to know?"
                    if not question.lower().startswith(("thank", "thx", "ok", "cool", "great"))
                    else "You're welcome! Anything else I can help with?"
                )
                yield sse("token", {"text": answer.text})
            elif generation.wants_human(question):
                # Explicit request for a person: hand off directly, no retrieval or LLM call needed.
                grounded = False
                answer.handoff = True
                answer.text = generation.HANDOFF_TEXT
                yield sse("token", {"text": answer.text})
            else:
                search_query = await generation.rewrite_query(question, history, answer.usage)
                chunks = await retrieve(ws["id"], search_query)
                top_score = chunks[0].score if chunks else 0.0
                yield sse("status", {"stage": "retrieved", "chunks": len(chunks), "top_score": round(top_score, 3)})
                if top_score < s.grounding_threshold:
                    # Grounding gate: nothing relevant enough was found, so refuse without calling the LLM.
                    grounded = False
                    answer.handoff = True
                    answer.text = generation.REFUSAL_TEXT
                    yield sse("token", {"text": answer.text})
                else:
                    async for delta in generation.stream_answer(question, history, chunks, ws["name"], answer):
                        yield sse("token", {"text": delta})
                    if answer.handoff and not answer.citations:
                        grounded = False
        except anthropic.APIError as e:
            log.error("LLM error: %s", e)
            answer.text = answer.text or "Sorry, the AI service is temporarily unavailable. Please try again."
            grounded = False
            yield sse("error", {"message": "The AI service is temporarily unavailable. Please try again."})

        latency_ms = int((time.perf_counter() - started) * 1000)
        async with pool().connection() as conn:
            await conn.execute(
                "INSERT INTO messages (conversation_id, role, content) VALUES (%s, 'user', %s)",
                (conversation_id, question),
            )
            cur = await conn.execute(
                """INSERT INTO messages (conversation_id, role, content, citations, grounded, top_score,
                                         input_tokens, output_tokens, cost_usd, latency_ms)
                   VALUES (%s, 'assistant', %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id::text""",
                (conversation_id, answer.text, json.dumps(answer.citations), grounded, top_score,
                 answer.usage.input_tokens, answer.usage.output_tokens, answer.usage.cost(), latency_ms),
            )
            message_id = (await cur.fetchone())["id"]
        yield sse("done", {
            "message_id": message_id,
            "citations": answer.citations,
            "handoff": answer.handoff,
            "grounded": grounded,
            "latency_ms": latency_ms,
        })

    return StreamingResponse(
        events(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


class FeedbackRequest(BaseModel):
    bot_key: str
    message_id: str
    value: int = Field(ge=-1, le=1)


@router.post("/feedback")
async def feedback(req: FeedbackRequest):
    ws = await workspace_by_bot_key(req.bot_key)
    async with pool().connection() as conn:
        await conn.execute(
            """UPDATE messages m SET feedback = %s FROM conversations c
               WHERE m.id::text = %s AND m.conversation_id = c.id AND c.workspace_id = %s""",
            (req.value, req.message_id, ws["id"]),
        )
    return {"ok": True}


class LeadRequest(BaseModel):
    bot_key: str
    email: EmailStr
    name: str | None = Field(default=None, max_length=200)
    message: str | None = Field(default=None, max_length=2000)
    conversation_id: str | None = None


async def _post_webhook(url: str, payload: dict) -> None:
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            await client.post(url, json=payload)
    except httpx.HTTPError as e:
        log.warning("lead webhook failed: %s", e)


@router.post("/leads")
async def create_lead(req: LeadRequest, request: Request, background: BackgroundTasks):
    limiter.check(f"lead:{client_ip(request)}", 5, 3600)
    ws = await workspace_by_bot_key(req.bot_key)
    async with pool().connection() as conn:
        conv = None
        if req.conversation_id:
            cur = await conn.execute(
                "SELECT id FROM conversations WHERE id::text = %s AND workspace_id = %s",
                (req.conversation_id, ws["id"]),
            )
            row = await cur.fetchone()
            conv = row["id"] if row else None
        await conn.execute(
            "INSERT INTO leads (workspace_id, conversation_id, name, email, message) VALUES (%s, %s, %s, %s, %s)",
            (ws["id"], conv, req.name, req.email, req.message),
        )
    webhook = (ws["settings"] or {}).get("lead_webhook_url") or get_settings().lead_webhook_url
    if webhook:
        background.add_task(_post_webhook, webhook, {
            "workspace": ws["name"], "name": req.name, "email": req.email,
            "message": req.message, "conversation_id": req.conversation_id,
        })
    return {"ok": True}
