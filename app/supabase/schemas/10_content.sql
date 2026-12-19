-- FER subjects and their material chunks.
-- Only the server (secret key / service_role) touches these tables.

create table public.subjects (
  code       text primary key,          -- FER subject code, e.g. 'oop'
  title      text not null,
  url        text not null,
  created_at timestamptz not null default now()
);

create table public.chunks (
  id              bigint generated always as identity primary key,
  subject_code    text not null references public.subjects (code) on delete cascade,
  source_key      text not null unique,  -- '<file url>#p<page>', makes ingest idempotent
  doc_title       text not null,
  folder          text,
  url             text not null,
  page_from       int not null,
  page_to         int not null,
  content         text not null,
  embedding       extensions.vector(1024) not null,
  embedding_model text not null default 'voyage-4',
  created_at      timestamptz not null default now()
);

create index chunks_subject_code_idx on public.chunks (subject_code);
create index chunks_embedding_idx on public.chunks using hnsw (embedding extensions.vector_cosine_ops);

alter table public.subjects enable row level security;
alter table public.chunks enable row level security;
revoke all on table public.subjects, public.chunks from anon, authenticated;
