# Design decisions

Short records of the trade-offs behind the system. Useful for anyone extending it (and for discussing it in interviews).

## 1. Postgres + pgvector instead of a dedicated vector database
**Decision:** store chunks, embeddings (HNSW index), full-text vectors (GIN index) and app data in one Postgres.
**Why:** hybrid search needs both vector and keyword indexes; keeping them next to the documents makes ingestion
transactional (a document is never half-indexed) and deletes cascade. One managed database (Neon) instead of two.
**Revisit when:** tens of millions of chunks, or filtered ANN queries get slow.

## 2. Hybrid retrieval with Reciprocal Rank Fusion, then a cross-encoder
**Decision:** run vector and keyword search in parallel (30 candidates each), fuse with RRF (k = 60), rerank the top 20 with a
cross-encoder, and keep 6 chunks.
**Why:** embeddings miss exact terms (plan names, error codes, SKUs); keyword search misses paraphrases. RRF merges ranked
lists without needing comparable scores. The cross-encoder reads query and chunk together and is what moved Hit@1 from 91% to 98%
in the evals.
**Detail:** the keyword query is an OR of the question's terms (`to_tsquery('a | b | c')`), not `websearch_to_tsquery`, which ANDs
every word and returns nothing for most natural-language questions.

## 3. Refuse before generating (the grounding gate)
**Decision:** if the best reranker score is below a threshold (0.2, picked from the sweep in `evals/RESULTS.md`), return a fixed
refusal and a handoff form without calling the LLM.
**Why:** cheaper and faster than letting the model decide, and fully predictable. The system prompt still tells the model to
decline when the sources don't answer the question: that's the second layer, for questions that look on-topic but aren't
answerable (and for jailbreaks phrased with on-topic words).
**Trade-off:** a strict threshold refuses some answerable questions (5% in the evals); a loose one lets more off-topic questions
reach the LLM. Every refusal is logged in the "Knowledge gaps" view, so false refusals are visible.

## 4. Numbered sources and server-side citation checking
**Decision:** pass chunks as `<source id="n">` blocks and ask for `[n]` markers; after generation, keep only numbers that refer
to a real source and return structured citation objects (document, section, page, snippet, score).
**Why:** works with any model, streams naturally, and the UI can show the exact passage behind each claim. Invented
citations are dropped instead of being shown to users.

## 5. Handoff signalled by a marker, filtered out of the stream
**Decision:** the model ends its reply with `[[HANDOFF]]` when it can't answer or the user asks for a human. The streaming
filter holds back any text that could be the beginning of the marker, so users never see it.
**Why:** simpler and faster than a tool-calling round trip for a single boolean signal.

## 6. Follow-up questions are rewritten before retrieval
**Decision:** when there is conversation history, a short LLM call turns "and on the annual plan?" into a standalone query.
**Why:** retrieving on the raw follow-up finds nothing. The rewrite costs one small request and only happens on follow-ups.

## 7. Local models by default, Voyage AI as an option
**Decision:** fastembed (`bge-small-en-v1.5`, 384-d) and a MiniLM cross-encoder run in-process; Voyage AI is one env var away.
**Why:** no extra API key for development and CI, and evals in CI are free. The container uses about 400 MB of RAM, which fits a
512 MB instance. Switching embedding models requires re-indexing (the vector dimension is part of the schema).

## 8. Abuse and cost controls for a public demo
- Per-IP sliding-window rate limits (chat, sandbox creation, leads).
- A global daily LLM budget, enforced from the stored per-message cost.
- Sandboxes expire after 24 h and are deleted (with cascades) whenever a new sandbox is created, so no scheduler is needed;
  10 documents, 4 MB per file (Vercel Functions cap request bodies at 4.5 MB).
- The crawler accepts only public http(s) URLs and re-checks every redirect hop against private, loopback and link-local
  addresses (SSRF protection).
- Retrieved text is wrapped in tags and treated as data, not instructions, in the system prompt.

## 9. Serverless-friendly by design
**Decision:** the API runs as a single Python function on Vercel (Fluid compute, region `fra1` next to Neon).
Ingestion runs inside the upload/crawl request instead of after the response, because serverless platforms don't guarantee
work after a response is sent; the DB pool opens in the lifespan hook, with a lazy fallback on first request.
**Trade-off:** in-memory rate limits are per instance, so they're a speed bump rather than a hard limit; the daily spend cap
in Postgres is the real cost guard. Local models are downloaded to `/tmp` on a cold start, which makes the first request
after an idle period slower.
