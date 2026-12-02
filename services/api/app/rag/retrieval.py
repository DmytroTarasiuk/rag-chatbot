"""Hybrid retrieval: pgvector (semantic) + Postgres full-text (keyword) -> RRF fusion -> cross-encoder rerank."""

import asyncio
from dataclasses import dataclass, field

from ..config import get_settings
from ..db import pool
from . import models


@dataclass
class Retrieved:
    id: str
    document_id: str
    document_title: str
    source_url: str | None
    heading: str | None
    page: int | None
    content: str
    rrf_score: float = 0.0
    score: float = 0.0  # reranker relevance 0..1
    ranks: dict = field(default_factory=dict)


VECTOR_SQL = """
SELECT c.id::text, c.document_id::text, d.title AS document_title, d.source_url, c.heading, c.page, c.content
FROM chunks c JOIN documents d ON d.id = c.document_id
WHERE c.workspace_id = %(ws)s AND d.status = 'ready'
ORDER BY c.embedding <=> %(vec)s::vector
LIMIT %(k)s
"""

KEYWORD_SQL = """
SELECT c.id::text, c.document_id::text, d.title AS document_title, d.source_url, c.heading, c.page, c.content
FROM chunks c JOIN documents d ON d.id = c.document_id,
     websearch_to_tsquery('english', %(q)s) query
WHERE c.workspace_id = %(ws)s AND d.status = 'ready' AND c.tsv @@ query
ORDER BY ts_rank_cd(c.tsv, query) DESC
LIMIT %(k)s
"""

# websearch_to_tsquery ANDs every term, which is too strict for natural questions;
# an OR query keeps recall high and lets RRF + the reranker sort out precision.
KEYWORD_OR_SQL = KEYWORD_SQL.replace(
    "websearch_to_tsquery('english', %(q)s) query",
    "to_tsquery('english', %(q)s) query",
)


def rrf_fuse(rankings: dict[str, list[str]], k: int = 60) -> dict[str, float]:
    """Reciprocal Rank Fusion: score(d) = sum over retrievers of 1 / (k + rank)."""
    scores: dict[str, float] = {}
    for ranked_ids in rankings.values():
        for rank, chunk_id in enumerate(ranked_ids, start=1):
            scores[chunk_id] = scores.get(chunk_id, 0.0) + 1.0 / (k + rank)
    return scores


def _or_query(text: str) -> str | None:
    import re

    words = [w for w in re.findall(r"[A-Za-z0-9]+", text.lower()) if len(w) > 2]
    return " | ".join(dict.fromkeys(words)) or None


async def _vector_search(workspace_id: str, query: str, k: int) -> list[dict]:
    vec = await models.embed_query(query)
    async with pool().connection() as conn:
        cur = await conn.execute(VECTOR_SQL, {"ws": workspace_id, "vec": vec, "k": k})
        return await cur.fetchall()


async def _keyword_search(workspace_id: str, query: str, k: int) -> list[dict]:
    or_q = _or_query(query)
    if not or_q:
        return []
    async with pool().connection() as conn:
        cur = await conn.execute(KEYWORD_OR_SQL, {"ws": workspace_id, "q": or_q, "k": k})
        return await cur.fetchall()


async def retrieve(
    workspace_id: str, query: str, top_k: int | None = None, use_rerank: bool = True, hybrid: bool = True
) -> list[Retrieved]:
    s = get_settings()
    top_k = top_k or s.context_chunks
    if hybrid:
        vector_rows, keyword_rows = await asyncio.gather(
            _vector_search(workspace_id, query, s.candidates_per_retriever),
            _keyword_search(workspace_id, query, s.candidates_per_retriever),
        )
    else:
        vector_rows, keyword_rows = await _vector_search(workspace_id, query, s.candidates_per_retriever), []

    by_id: dict[str, Retrieved] = {}
    for row in [*vector_rows, *keyword_rows]:
        by_id.setdefault(row["id"], Retrieved(**row))
    rankings = {"vector": [r["id"] for r in vector_rows], "keyword": [r["id"] for r in keyword_rows]}
    for name, ids in rankings.items():
        for rank, cid in enumerate(ids, start=1):
            by_id[cid].ranks[name] = rank
    for cid, score in rrf_fuse(rankings).items():
        by_id[cid].rrf_score = score

    candidates = sorted(by_id.values(), key=lambda r: r.rrf_score, reverse=True)[: s.rerank_top_n]
    if not candidates:
        return []
    if use_rerank:
        texts = [f"{c.heading}\n{c.content}" if c.heading else c.content for c in candidates]
        for c, score in zip(candidates, await models.rerank(query, texts), strict=False):
            c.score = score
        candidates.sort(key=lambda r: r.score, reverse=True)
    return candidates[:top_k]
