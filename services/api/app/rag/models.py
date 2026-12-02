"""Embedding + reranking providers behind one interface.

local  -> fastembed (ONNX, CPU, no API key) - default for development and evals
voyage -> Voyage AI API - lower memory footprint for small production instances
"""

import asyncio
import math
from functools import lru_cache

import httpx

from ..config import get_settings

VOYAGE_URL = "https://api.voyageai.com/v1"


@lru_cache
def _local_embedder():
    from fastembed import TextEmbedding

    return TextEmbedding(model_name=get_settings().embed_model)


@lru_cache
def _local_reranker():
    from fastembed.rerank.cross_encoder import TextCrossEncoder

    return TextCrossEncoder(model_name=get_settings().rerank_model)


def warm_up() -> None:
    """Load local models at startup so the first request is not slow."""
    s = get_settings()
    if s.embed_provider == "local":
        list(_local_embedder().embed(["warm up"]))
    if s.rerank_provider == "local":
        list(_local_reranker().rerank("warm up", ["warm up"]))


async def _voyage(path: str, payload: dict) -> dict:
    s = get_settings()
    if not s.voyage_api_key:
        raise RuntimeError("VOYAGE_API_KEY is not set")
    async with httpx.AsyncClient(timeout=60) as client:
        r = await client.post(
            f"{VOYAGE_URL}/{path}",
            json=payload,
            headers={"Authorization": f"Bearer {s.voyage_api_key}"},
        )
        r.raise_for_status()
        return r.json()


async def embed_documents(texts: list[str]) -> list[list[float]]:
    s = get_settings()
    if s.embed_provider == "voyage":
        out: list[list[float]] = []
        for i in range(0, len(texts), 64):
            data = await _voyage(
                "embeddings",
                {"input": texts[i : i + 64], "model": s.embed_model, "input_type": "document",
                 "output_dimension": s.embed_dim},
            )
            out.extend(d["embedding"] for d in sorted(data["data"], key=lambda d: d["index"]))
        return out
    vectors = await asyncio.to_thread(lambda: list(_local_embedder().embed(texts, batch_size=32)))
    return [v.tolist() for v in vectors]


async def embed_query(text: str) -> list[float]:
    s = get_settings()
    if s.embed_provider == "voyage":
        data = await _voyage(
            "embeddings",
            {"input": [text], "model": s.embed_model, "input_type": "query", "output_dimension": s.embed_dim},
        )
        return data["data"][0]["embedding"]
    vectors = await asyncio.to_thread(lambda: list(_local_embedder().query_embed(text)))
    return vectors[0].tolist()


async def rerank(query: str, documents: list[str]) -> list[float]:
    """Return a relevance score in 0..1 for each document, in input order."""
    if not documents:
        return []
    s = get_settings()
    if s.rerank_provider == "voyage":
        data = await _voyage("rerank", {"query": query, "documents": documents, "model": s.rerank_model})
        scores = [0.0] * len(documents)
        for item in data["data"]:
            scores[item["index"]] = float(item["relevance_score"])
        return scores
    logits = await asyncio.to_thread(lambda: list(_local_reranker().rerank(query, documents)))
    return [1 / (1 + math.exp(-float(x))) for x in logits]
