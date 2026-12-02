"""Ingestion: parse -> chunk -> embed -> store. Runs as a background task; status lives on the document row."""

import hashlib
import logging

from ..db import pool
from . import models
from .chunking import chunk_sections, embedding_text
from .parsing import Section, html_title, parse_file, parse_html

log = logging.getLogger(__name__)


def checksum(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


async def create_document(workspace_id: str, title: str, source_type: str, source_url: str | None, digest: str) -> str | None:
    """Insert a document row in 'processing' state. Returns None if identical content already exists."""
    async with pool().connection() as conn:
        cur = await conn.execute(
            """INSERT INTO documents (workspace_id, title, source_type, source_url, checksum)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (workspace_id, checksum) DO NOTHING
               RETURNING id::text""",
            (workspace_id, title, source_type, source_url, digest),
        )
        row = await cur.fetchone()
        return row["id"] if row else None


async def index_sections(workspace_id: str, document_id: str, title: str, sections: list[Section]) -> int:
    chunks = chunk_sections(sections)
    if not chunks:
        raise ValueError("No readable text found in this document.")
    vectors = await models.embed_documents([embedding_text(c, title) for c in chunks])
    async with pool().connection() as conn:
        async with conn.transaction():
            await conn.execute("DELETE FROM chunks WHERE document_id = %s", (document_id,))
            async with conn.cursor() as cur:
                await cur.executemany(
                    """INSERT INTO chunks (workspace_id, document_id, ordinal, heading, page, content, embedding)
                       VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                    [(workspace_id, document_id, c.ordinal, c.heading, c.page, c.content, v)
                     for c, v in zip(chunks, vectors, strict=False)],
                )
            await conn.execute(
                "UPDATE documents SET status = 'ready', chunk_count = %s, error = NULL WHERE id = %s",
                (len(chunks), document_id),
            )
    return len(chunks)


async def mark_failed(document_id: str, error: str) -> None:
    async with pool().connection() as conn:
        await conn.execute(
            "UPDATE documents SET status = 'failed', error = %s WHERE id = %s", (error[:500], document_id)
        )


async def ingest_file(workspace_id: str, document_id: str, filename: str, data: bytes) -> None:
    try:
        sections = parse_file(filename, data)
        await index_sections(workspace_id, document_id, filename, sections)
    except Exception as e:  # noqa: BLE001 - any failure is reported on the document row
        log.exception("ingest failed for %s", filename)
        await mark_failed(document_id, str(e) or e.__class__.__name__)


async def ingest_html_page(workspace_id: str, url: str, html: str) -> str | None:
    """Index one crawled page as its own document (so citations link to the exact page)."""
    digest = checksum(html.encode())
    title = html_title(html) or url
    document_id = await create_document(workspace_id, title, "url", url, digest)
    if document_id is None:
        return None
    try:
        await index_sections(workspace_id, document_id, title, parse_html(html))
    except Exception as e:  # noqa: BLE001
        await mark_failed(document_id, str(e) or e.__class__.__name__)
    return document_id
