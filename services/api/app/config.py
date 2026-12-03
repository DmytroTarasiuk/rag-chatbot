from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql://rag:rag@localhost:5432/rag"

    # Generation (Anthropic). Haiku 5.5 keeps the public demo cheap; LLM_MODEL=claude-opus-5-5 for the best quality.
    anthropic_api_key: str | None = None
    llm_model: str = "claude-haiku-5-5"
    llm_effort: str = "low"
    llm_max_tokens: int = 2048
    # USD per 1M tokens, used for cost tracking and the daily spend cap.
    llm_price_in: float = 0.1
    llm_price_out: float = 0.5

    # Embeddings + reranking: "local" (fastembed, no key) or "voyage" (Voyage AI API).
    embed_provider: str = "local"
    embed_model: str = "BAAI/bge-small-en-v1.5"
    embed_dim: int = 384
    rerank_provider: str = "local"
    rerank_model: str = "Xenova/ms-marco-MiniLM-L-6-v2"
    voyage_api_key: str | None = None

    # Retrieval
    candidates_per_retriever: int = 30
    rerank_top_n: int = 20
    context_chunks: int = 6
    # Minimum reranker relevance (0..1) of the best chunk. Below it the bot refuses and offers handoff.
    grounding_threshold: float = 0.2

    # Safety and limits
    cors_origins: str = "*"
    daily_budget_usd: float = 2.0
    rate_limit_per_minute: int = 12
    max_upload_mb: int = 4  # Vercel Functions cap request bodies at 4.5 MB
    max_docs_per_sandbox: int = 10
    max_crawl_pages: int = 15
    sandbox_ttl_hours: int = 24
    demo_admin_token: str | None = None

    # Optional lead webhook (e.g. a CRM or Zapier/n8n hook); leads are always stored in the DB.
    lead_webhook_url: str | None = None


@lru_cache
def get_settings() -> Settings:
    return Settings()
