"""Admin console endpoints (authenticated by the workspace admin token)."""

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from ..config import get_settings
from ..db import pool
from ..rag import crawl as crawler
from ..rag.ingest import checksum, create_document, ingest_file, ingest_html_page
from ..rag.parsing import SUPPORTED_EXTENSIONS
from ..security import client_ip, limiter, new_token, require_admin

router = APIRouter(prefix="/v1/workspaces", tags=["console"])


class CreateWorkspace(BaseModel):
    name: str = Field(default="My Assistant", min_length=1, max_length=80)


@router.post("")
async def create_workspace(body: CreateWorkspace, request: Request):
    """Create a temporary sandbox workspace (deleted after SANDBOX_TTL_HOURS)."""
    s = get_settings()
    limiter.check(f"ws:{client_ip(request)}", 5, 3600)
    expires = datetime.now(UTC) + timedelta(hours=s.sandbox_ttl_hours)
    bot_key, admin_token = new_token("bot"), new_token("adm")
    async with pool().connection() as conn:
        # Opportunistic cleanup: no long-running scheduler is needed (works on serverless too).
        await conn.execute("DELETE FROM workspaces WHERE is_sandbox AND expires_at < now()")
        cur = await conn.execute(
            """INSERT INTO workspaces (name, bot_key, admin_token, is_sandbox, expires_at)
               VALUES (%s, %s, %s, true, %s) RETURNING id::text""",
            (body.name, bot_key, admin_token, expires),
        )
        ws_id = (await cur.fetchone())["id"]
    return {"id": ws_id, "name": body.name, "bot_key": bot_key, "admin_token": admin_token,
            "expires_at": expires.isoformat()}


@router.get("/{workspace_id}")
async def get_workspace(ws: dict = Depends(require_admin)):
    async with pool().connection() as conn:
        cur = await conn.execute(
            """SELECT
                 (SELECT count(*) FROM documents WHERE workspace_id = %(ws)s) AS documents,
                 (SELECT count(*) FROM chunks WHERE workspace_id = %(ws)s) AS chunks,
                 (SELECT count(*) FROM conversations WHERE workspace_id = %(ws)s) AS conversations,
                 (SELECT count(*) FROM leads WHERE workspace_id = %(ws)s) AS leads,
                 count(m.id) FILTER (WHERE m.role = 'assistant') AS answers,
                 count(m.id) FILTER (WHERE m.role = 'assistant' AND m.grounded = false) AS unanswered,
                 count(m.id) FILTER (WHERE m.feedback = 1) AS thumbs_up,
                 count(m.id) FILTER (WHERE m.feedback = -1) AS thumbs_down,
                 coalesce(sum(m.cost_usd), 0)::float AS cost_usd,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY m.latency_ms) AS p50_latency_ms
               FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id
               WHERE c.workspace_id = %(ws)s""",
            {"ws": ws["id"]},
        )
        stats = await cur.fetchone()
    return {
        "id": ws["id"], "name": ws["name"], "bot_key": ws["bot_key"], "is_sandbox": ws["is_sandbox"],
        "expires_at": ws["expires_at"].isoformat() if ws["expires_at"] else None,
        "stats": stats,
    }


@router.get("/{workspace_id}/documents")
async def list_documents(ws: dict = Depends(require_admin)):
    async with pool().connection() as conn:
        cur = await conn.execute(
            """SELECT id::text, title, source_type, source_url, status, error, chunk_count, created_at
               FROM documents WHERE workspace_id = %s ORDER BY created_at DESC""",
            (ws["id"],),
        )
        return await cur.fetchall()


async def _check_doc_quota(ws: dict, adding: int = 1) -> None:
    if not ws["is_sandbox"]:
        return
    async with pool().connection() as conn:
        cur = await conn.execute("SELECT count(*) AS n FROM documents WHERE workspace_id = %s", (ws["id"],))
        n = (await cur.fetchone())["n"]
    if n + adding > get_settings().max_docs_per_sandbox:
        raise HTTPException(400, f"Sandbox limit is {get_settings().max_docs_per_sandbox} documents.")


@router.post("/{workspace_id}/documents", status_code=201)
async def upload_document(file: UploadFile, ws: dict = Depends(require_admin)):
    s = get_settings()
    name = file.filename or "upload"
    ext = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in SUPPORTED_EXTENSIONS:
        raise HTTPException(400, f"Unsupported file type. Use one of: {', '.join(sorted(SUPPORTED_EXTENSIONS))}")
    data = await file.read(s.max_upload_mb * 1024 * 1024 + 1)
    if len(data) > s.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"File is larger than {s.max_upload_mb} MB.")
    await _check_doc_quota(ws)
    doc_id = await create_document(ws["id"], name, "file", None, checksum(data))
    if doc_id is None:
        raise HTTPException(409, "This file is already in the knowledge base.")
    # Ingest inside the request: serverless platforms don't guarantee work after the response is sent.
    await ingest_file(ws["id"], doc_id, name, data)
    return {"id": doc_id}


class CrawlRequest(BaseModel):
    url: str = Field(max_length=2000)
    max_pages: int | None = Field(default=None, ge=1, le=50)


async def _crawl_and_ingest(workspace_id: str, url: str, max_pages: int) -> int:
    pages = await crawler.crawl(url, max_pages)
    for page_url, html in pages:
        await ingest_html_page(workspace_id, page_url, html)
    return len(pages)


@router.post("/{workspace_id}/crawl")
async def crawl_site(body: CrawlRequest, ws: dict = Depends(require_admin)):
    s = get_settings()
    try:
        await crawler.assert_public_url(body.url)
    except crawler.BlockedURLError as e:
        raise HTTPException(400, str(e)) from e
    max_pages = min(body.max_pages or s.max_crawl_pages, s.max_crawl_pages)
    if ws["is_sandbox"]:
        await _check_doc_quota(ws)
        async with pool().connection() as conn:
            cur = await conn.execute("SELECT count(*) AS n FROM documents WHERE workspace_id = %s", (ws["id"],))
            max_pages = min(max_pages, s.max_docs_per_sandbox - (await cur.fetchone())["n"])
    pages = await _crawl_and_ingest(ws["id"], body.url, max_pages)
    return {"pages": pages}


@router.delete("/{workspace_id}/documents/{document_id}")
async def delete_document(document_id: str, ws: dict = Depends(require_admin)):
    async with pool().connection() as conn:
        await conn.execute("DELETE FROM documents WHERE id::text = %s AND workspace_id = %s", (document_id, ws["id"]))
    return {"ok": True}


@router.get("/{workspace_id}/conversations")
async def list_conversations(ws: dict = Depends(require_admin), limit: int = 50):
    async with pool().connection() as conn:
        cur = await conn.execute(
            """SELECT c.id::text, c.created_at,
                      coalesce(json_agg(json_build_object(
                        'id', m.id, 'role', m.role, 'content', m.content, 'citations', m.citations,
                        'grounded', m.grounded, 'top_score', m.top_score, 'latency_ms', m.latency_ms,
                        'cost_usd', m.cost_usd, 'feedback', m.feedback, 'created_at', m.created_at)
                        ORDER BY m.created_at) FILTER (WHERE m.id IS NOT NULL), '[]') AS messages
               FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id
               WHERE c.workspace_id = %s
               GROUP BY c.id ORDER BY c.created_at DESC LIMIT %s""",
            (ws["id"], min(limit, 200)),
        )
        return [r for r in await cur.fetchall() if r["messages"]]


@router.get("/{workspace_id}/unanswered")
async def unanswered(ws: dict = Depends(require_admin)):
    """Questions the bot could not answer from the knowledge base: the to-do list for content gaps."""
    async with pool().connection() as conn:
        cur = await conn.execute(
            """SELECT q.content AS question, a.top_score, a.created_at
               FROM messages a
               JOIN conversations c ON c.id = a.conversation_id
               JOIN LATERAL (
                 SELECT content FROM messages u
                 WHERE u.conversation_id = a.conversation_id AND u.role = 'user' AND u.created_at <= a.created_at
                 ORDER BY u.created_at DESC LIMIT 1) q ON true
               WHERE c.workspace_id = %s AND a.role = 'assistant' AND a.grounded = false
               ORDER BY a.created_at DESC LIMIT 100""",
            (ws["id"],),
        )
        return await cur.fetchall()


@router.get("/{workspace_id}/leads")
async def list_leads(ws: dict = Depends(require_admin)):
    async with pool().connection() as conn:
        cur = await conn.execute(
            """SELECT id::text, name, email, message, conversation_id::text, created_at
               FROM leads WHERE workspace_id = %s ORDER BY created_at DESC""",
            (ws["id"],),
        )
        return await cur.fetchall()
