-- {EMBED_DIM} is substituted at startup from settings.embed_dim.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS workspaces (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name          text NOT NULL,
    bot_key       text NOT NULL UNIQUE,          -- public, used by the widget
    admin_token   text NOT NULL,                 -- secret, used by the console
    is_sandbox    boolean NOT NULL DEFAULT true,
    settings      jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at    timestamptz NOT NULL DEFAULT now(),
    expires_at    timestamptz
);

CREATE TABLE IF NOT EXISTS documents (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title         text NOT NULL,
    source_type   text NOT NULL,                 -- file | url
    source_url    text,
    checksum      text NOT NULL,
    status        text NOT NULL DEFAULT 'processing', -- processing | ready | failed
    error         text,
    chunk_count   int NOT NULL DEFAULT 0,
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, checksum)
);

CREATE TABLE IF NOT EXISTS chunks (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    document_id   uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    ordinal       int NOT NULL,
    heading       text,
    page          int,
    content       text NOT NULL,
    embedding     vector({EMBED_DIM}) NOT NULL,
    tsv           tsvector GENERATED ALWAYS AS (
                    setweight(to_tsvector('english', coalesce(heading, '')), 'A') ||
                    setweight(to_tsvector('english', content), 'B')) STORED
);
CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS chunks_tsv_gin ON chunks USING gin (tsv);
CREATE INDEX IF NOT EXISTS chunks_workspace ON chunks (workspace_id);

CREATE TABLE IF NOT EXISTS conversations (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    channel       text NOT NULL DEFAULT 'widget',
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            text NOT NULL,               -- user | assistant
    content         text NOT NULL,
    citations       jsonb NOT NULL DEFAULT '[]'::jsonb,
    grounded        boolean,                     -- false = refused / handed off
    top_score       real,
    input_tokens    int,
    output_tokens   int,
    cost_usd        numeric(10, 6) NOT NULL DEFAULT 0,
    latency_ms      int,
    feedback        smallint,                    -- 1 / -1
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS messages_created ON messages (created_at);

CREATE TABLE IF NOT EXISTS leads (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
    name            text,
    email           text NOT NULL,
    message         text,
    created_at      timestamptz NOT NULL DEFAULT now()
);
