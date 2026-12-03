# RAG Chatbot Portfolio Project: Plan

Goal: one portfolio project that wins the **first Upwork contract** for an "AI Engineer | RAG, LLM Apps & AI Chatbots" profile.

Repo: https://github.com/DmytroTarasiuk/rag-chatbot (currently empty)

---

## 1. Research findings

### Your profile (as of 2026-12-02)
- **Strong positioning:** a clear AI/RAG headline, a Robot Dreams "Agentic RAG Architecture" certificate (Sep 2026), 4+ years of full-stack work, English/Polish/Ukrainian, EU time zone.
- **Your overview makes three claims that need proof:** answers "cite sources", the bot says "I don't know" instead of guessing, and LLMs get integrated "inside your existing web app".
- **Biggest gap:** **0 jobs, and no AI project in the portfolio.** Both portfolio items (NEXA 3D landing page, Data Room) are general web work. A client reading "RAG engineer" finds no RAG proof.
- Only **3 Connects**, at $12/hr. Each proposal has to count, and a Project Catalog offer gives a second way in that needs no Connects.

### What clients are posting (Upwork search, "RAG chatbot" / "AI chatbot website knowledge base", sorted by recency)
| Job type | Example | Budget | What it tells us |
|---|---|---|---|
| Chatbot over business docs | "Build Python RAG Assistant for Business Documents" | $50 fixed | ingestion + retrieval + a simple UI; very common, small budgets |
| Website support / lead bot | "AI Patient Engagement Chatbot" (has a bot, wants better lead capture and CRM handoff) | $300 fixed | embeddable widget, natural data collection, CRM/webhook integration |
| Support chatbot integrated with existing systems | "AI Support Chatbot Development" | 1–3 months | integration, UX, communication |
| Production RAG / applied AI roles | "Software Engineer (Applied AI/LLM)", "AI Product Developer" | long-term, hourly | hybrid search, re-ranking, grounding checks, **evals**, prompt-injection defence, multi-model, MCP, observability |

Most posts have **50+ proposals**. Several RAG posts ask applicants to:
1. link 1–2 RAG projects they have actually built,
2. explain how they would design the pipeline and **how they would evaluate quality**,
3. explain **how the bot avoids answering questions outside the knowledge base**.

### Current technical consensus (2026)
Postgres + **pgvector (HNSW)** + full-text search → **hybrid retrieval with RRF** → **cross-encoder reranking** of about the top 30–50 → grounded generation with citations → **retrieval and generation evaluated separately**. A dedicated vector DB is only needed past roughly 10M vectors.

### Conclusion
A generic "chat with your PDF" demo won't stand out, because there are hundreds of them. The project has to:
1. **look like what small-business clients buy**: a chatbot trained on their docs and embedded on their website, with lead capture;
2. **prove the claims in your profile with numbers**: citations, refusal accuracy, an eval score;
3. **answer the questions clients ask in posts**, so each proposal can say "here's exactly how I did it, live";
4. **let a client test it on their own document in about 60 seconds**, which is the strongest selling feature.

---

## 2. The product: "Groundwork": a cited-answer AI assistant for any website

> Upload docs or a website URL → get an assistant that answers **only** from them, **cites every claim**, says "I don't know" and hands off to a human when unsure, and drops onto any site with one `<script>` tag.

(The name is a placeholder. The demo company in it is **fictional**. Never use a real brand.)

### Features, mapped to the jobs they win
| Feature | Proves / wins |
|---|---|
| Ingest PDF, DOCX, MD, TXT, CSV, plus **website crawl by URL** | "chatbot over our docs / our website" jobs |
| Hybrid search (pgvector + Postgres FTS, RRF) + reranker | "advanced RAG" requirements in senior posts |
| **Inline citations** → click to open the source chunk, highlighted | your profile's "cites sources" claim |
| **Grounding gate**: refuses when retrieval confidence is low, then offers handoff | "how do you stop it answering outside the KB?" |
| Streaming answers (SSE), conversation memory with query rewriting | production-feel UX |
| **Embeddable widget** (`<script src=…/widget.js data-bot="…">`), themeable | "add chatbot to our website" jobs |
| **Lead capture through tool calling** (name, email, need), sent to a webhook or email, CSV export | patient-engagement / sales-bot jobs, CRM integration |
| Admin dashboard: sources, conversations, **unanswered questions**, thumbs up/down | shows product thinking, not just a demo |
| **Eval suite + CI badge**: retrieval recall@k, faithfulness, refusal accuracy, latency, cost per answer | "how would you evaluate quality?" (the main differentiator) |
| Model-agnostic: OpenAI / Anthropic switch through config | "OpenAI, Claude and others" from your profile |
| Prompt-injection guard, rate limits, per-workspace isolation | security questions in senior posts |
| **Public sandbox**: "Try it on your own PDF", a temporary workspace deleted after 24h | turns a portfolio view into a sales demo |

### Stretch (after v1 ships, not before)
- MCP server exposing the knowledge base as a tool (asked for in senior posts)
- Telegram / WhatsApp channel
- Google Drive / Notion connector with scheduled re-sync
- Agentic multi-step retrieval for comparison questions

---

## 3. Architecture

```
            ┌──────────────── apps/web (Next.js, TypeScript) ─────────────────┐
 visitors → │ landing + live demo │ admin dashboard │ sandbox "try your PDF"    │
            └───────────────┬──────────────────────────────────────────────────┘
 any site → apps/widget (tiny vanilla-TS bundle, Shadow DOM) ──┐
                            │ REST + SSE                       │
            ┌───────────────▼──────────── services/api (FastAPI, Python) ─────┐
            │ ingest: parse → clean → heading-aware chunking → embed           │
            │ retrieve: vector(HNSW) ∥ FTS → RRF → rerank → grounding gate     │
            │ generate: prompt w/ numbered sources → stream → citation check   │
            │ tools: capture_lead, request_handoff                             │
            │ background jobs: ingestion, crawling, sandbox cleanup            │
            └───────┬───────────────────────────┬──────────────────────────────┘
                    │                           │
          Postgres + pgvector            LLM / embeddings / rerank APIs
          (+ object storage for files)   + Langfuse tracing
```

Why this stack: it matches your profile exactly (Python/FastAPI, TypeScript/Next.js, Docker, AWS) and the 2026 RAG consensus. Using Postgres for everything (vectors, FTS, app data) keeps it cheap and simple to explain to clients.

### Data model (core)
`workspaces` · `documents` (status, source_url, checksum) · `chunks` (text, embedding vector, tsvector, heading_path, page, doc_id) · `conversations` · `messages` (citations JSON, retrieval scores, tokens, cost, latency) · `leads` · `feedback`

### Repo layout
```
rag-chatbot/
├─ apps/web/            Next.js App Router: landing, demo, dashboard
├─ apps/widget/         embeddable chat widget (Vite, Shadow DOM)
├─ services/api/        FastAPI + RAG pipeline (app/rag/{ingest,chunk,retrieve,rerank,generate})
├─ evals/               golden set (jsonl), runner, results history
├─ infra/               docker-compose, Dockerfiles, migrations
├─ demo-data/           fictional company knowledge base
└─ docs/                architecture.md, decisions (ADRs), screenshots
```

---

## 4. Milestones (about 3 weeks part-time, shippable at the end of each)

**Week 1: core RAG + evals (the engine)**
1. Monorepo, docker-compose (Postgres+pgvector, api, web), CI (lint, type-check, tests).
2. Ingestion: parsers, heading-aware chunking, embeddings, dedupe by checksum.
3. Hybrid retrieval + RRF + reranker; grounding gate with a tuned threshold.
4. Fictional demo knowledge base (~30 docs) and a **golden set of ~50 Qs**, ~10 of them out-of-scope or adversarial.
5. Eval runner → `evals/results.md` with real numbers; runs in CI on PRs.

**Week 2: product (what clients see)**

6. Chat API with SSE streaming, citations, memory, lead + handoff tools.
7. Next.js dashboard: upload/crawl, sources list, playground with a citation side panel, conversations, unanswered questions.
8. Embeddable widget + "copy embed snippet" page; a demo page shows it on a fictional business site.

**Week 3: ship + sell**

9. Deploy (web on Vercel; API container on Render/Fly/AWS App Runner; managed Postgres), Langfuse tracing, rate limits, spend cap.
10. Public sandbox with 24h auto-delete and file size/page limits.
11. README for clients: GIF, live link, architecture diagram, **eval table**, "how it avoids hallucinations", cost per 1k answers, run locally in one command.
12. Sales assets (section 5).

Rule: **get the eval numbers first, then polish the UI.** The numbers are what separate this project from the hundreds of other chatbot demos.

---

## 5. Turning it into the first job
1. **Upwork portfolio item #1**: case-study format (Problem → Approach → Results with eval numbers → Stack), 4–6 screenshots, live link, 2-min Loom walkthrough. Move the NEXA and Data Room items below it.
2. **Project Catalog offer**: "AI assistant trained on your docs/website, with cited answers, embedded on your site, in 5 days". Three tiers (e.g. $150 / $350 / $700). Clients come to you, and it costs no Connects.
3. **Proposal template** that answers the three standard client questions with links to the exact file or eval result, and opens with "Try it on your own document: <sandbox link>".
4. Profile: add the live demo link to the overview; GitHub pinned repo with a clean README.
5. Optional: a short LinkedIn/dev.to post "How I measured hallucinations in my RAG chatbot" for credibility and SEO.

---

## 6. Defaults I'll use unless you say otherwise
- Generation: a small, cheap model (Claude Haiku or the GPT mini tier) with provider switching through config; embeddings: OpenAI `text-embedding-3-small`; reranker: Cohere Rerank, with a local bge-reranker as the fallback.
- Demo business: a fictional company with fictional docs.
- Hosting budget aimed at under $10/month, with a hard daily spend cap on LLM calls in the public demo.

## 7. Open questions for you
1. Which LLM API keys do you have (OpenAI, Anthropic, Cohere)?
2. Hosting preference: AWS (matches your profile) or the cheapest simple option (Vercel + Render/Fly + Neon)?
3. Demo niche: dental clinic, SaaS help center, or e-commerce store? (Recommended: **SaaS help center + e-commerce returns policy**, the most common client types.)

---

## 8. Progress (2026-12-03)

Decisions: Anthropic (Claude Haiku 5.5) for generation · $0 hosting without a card: Vercel (web + API as a Python function) + Neon · demo niche: fictional SaaS help center ("Quillmate").

Done:
- [x] Week 1 core: ingestion (PDF/DOCX/MD/TXT/CSV/HTML + crawler with SSRF guard), heading-aware chunking, pgvector + FTS hybrid
      retrieval with RRF, cross-encoder reranking, grounding gate, Claude generation with verified citations, handoff marker,
      follow-up query rewriting, 50-question golden set + eval runner (retrieval ablation + threshold sweep), 16 unit tests
- [x] Week 2 product: streaming chat API, leads, feedback, sandbox workspaces (24h TTL), console (knowledge, playground,
      conversations, knowledge gaps, leads, embed), 9 KB Shadow-DOM widget, landing page with live demo, /demo mock site
- [x] Week 3 partly: Dockerfile, docker-compose, render.yaml, CI (lint, tests, retrieval-quality gate), README, docs/decisions.md

Next:
- [x] End-to-end evals on Haiku (95% accuracy, 100% refusals) on the landing page and README
- [x] Live: web https://groundwork-rag-three.vercel.app · API https://groundwork-api-tau.vercel.app (Neon seeded)
- [ ] Reset the Neon password (it was pasted in chat), update DATABASE_URL in Vercel and .env.production
- [ ] Record a 2-minute Loom walkthrough, take screenshots, publish the Upwork portfolio item and Project Catalog offer
