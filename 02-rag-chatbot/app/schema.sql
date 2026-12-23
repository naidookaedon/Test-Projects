-- Applied on every start and before ingestion; every statement is idempotent.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
    slug        text PRIMARY KEY,
    title       text NOT NULL,
    source_url  text NOT NULL,
    sha256      char(64) NOT NULL,
    pages       integer NOT NULL,
    ocr         boolean NOT NULL DEFAULT false,
    ingested_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chunks (
    id            bigserial PRIMARY KEY,
    document_slug text NOT NULL REFERENCES documents(slug) ON DELETE CASCADE,
    ordinal       integer NOT NULL,
    section       text,
    heading       text NOT NULL,
    chapter       text,
    page_start    integer NOT NULL,
    page_end      integer NOT NULL,
    content       text NOT NULL,
    embedding     vector(384) NOT NULL,
    -- Full-text index for exact legal terms ("braai", "section 23") that embeddings can blur.
    tsv           tsvector GENERATED ALWAYS AS (
                      setweight(to_tsvector('english', coalesce(heading, '')), 'A') ||
                      setweight(to_tsvector('english', content), 'B')
                  ) STORED,
    UNIQUE (document_slug, ordinal)
);

CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS chunks_tsv_gin ON chunks USING gin (tsv);

-- One row per answered question, used for rate limiting and the global daily cap.
CREATE TABLE IF NOT EXISTS question_log (
    id         bigserial PRIMARY KEY,
    asked_at   timestamptz NOT NULL DEFAULT now(),
    client_key char(64) NOT NULL,          -- salted hash of the client IP, never the IP itself
    used_llm   boolean NOT NULL,
    latency_ms integer NOT NULL
);
CREATE INDEX IF NOT EXISTS question_log_client_time ON question_log (client_key, asked_at);
CREATE INDEX IF NOT EXISTS question_log_time ON question_log (asked_at);

CREATE TABLE IF NOT EXISTS eval_runs (
    id         bigserial PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    config     jsonb NOT NULL,
    summary    jsonb NOT NULL,
    results    jsonb NOT NULL
);
