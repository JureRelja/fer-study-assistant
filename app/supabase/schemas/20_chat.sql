-- Chat sessions. No auth yet: a session belongs to an anonymous browser id (client_id).

create table public.sessions (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null,
  subject_code text references public.subjects (code) on delete set null,
  title        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index sessions_client_id_updated_at_idx on public.sessions (client_id, updated_at desc);
create index sessions_subject_code_idx on public.sessions (subject_code);

create table public.messages (
  id         bigint generated always as identity primary key,
  session_id uuid not null references public.sessions (id) on delete cascade,
  role       text not null check (role in ('user', 'assistant', 'system')),
  content    jsonb not null,               -- full API content blocks, append-only
  chunk_ids  bigint[] not null default '{}', -- chunks retrieved for this turn
  created_at timestamptz not null default now()
);

create index messages_session_id_id_idx on public.messages (session_id, id);

alter table public.sessions enable row level security;
alter table public.messages enable row level security;
revoke all on table public.sessions, public.messages from anon, authenticated;
