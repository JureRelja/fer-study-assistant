SET local check_function_bodies = off;

CREATE EXTENSION "vector" SCHEMA "extensions";

CREATE TABLE "public"."chunks" (
  "id"              bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  "subject_code"    text                     NOT NULL,
  "source_key"      text                     NOT NULL,
  "doc_title"       text                     NOT NULL,
  "folder"          text,
  "url"             text                     NOT NULL,
  "page_from"       integer                  NOT NULL,
  "page_to"         integer                  NOT NULL,
  "content"         text                     NOT NULL,
  "embedding"       extensions.vector(1024)  NOT NULL,
  "embedding_model" text                     NOT NULL DEFAULT 'voyage-4'::text,
  "created_at"      timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "chunks_pkey" PRIMARY KEY (id),
  CONSTRAINT "chunks_source_key_key" UNIQUE (source_key)
);

ALTER TABLE "public"."chunks"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."chunks" FROM "anon", "authenticated";

CREATE TABLE "public"."messages" (
  "id"         bigint                   GENERATED ALWAYS AS IDENTITY NOT NULL,
  "session_id" uuid                     NOT NULL,
  "role"       text                     NOT NULL,
  "content"    jsonb                    NOT NULL,
  "chunk_ids"  bigint[]                 NOT NULL DEFAULT '{}'::bigint[],
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "messages_pkey" PRIMARY KEY (id),
  CONSTRAINT "messages_role_check" CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text, 'system'::text])))
);

ALTER TABLE "public"."messages"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."messages" FROM "anon", "authenticated";

CREATE TABLE "public"."sessions" (
  "id"           uuid                     NOT NULL DEFAULT gen_random_uuid(),
  "client_id"    uuid                     NOT NULL,
  "subject_code" text,
  "title"        text,
  "created_at"   timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at"   timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "sessions_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."sessions"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."sessions" FROM "anon", "authenticated";

CREATE TABLE "public"."subjects" (
  "code"       text                     NOT NULL,
  "title"      text                     NOT NULL,
  "url"        text                     NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "subjects_pkey" PRIMARY KEY (code)
);

ALTER TABLE "public"."subjects"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."subjects" FROM "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.match_chunks (
  query_embedding extensions.vector,
  p_subject_code  text,
  match_count     integer           DEFAULT 8
)
  RETURNS TABLE (
    id         bigint,
    doc_title  text,
    url        text,
    page_from  integer,
    page_to    integer,
    content    text,
    similarity double precision
  )
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  AS $function$
  with subject_chunks as materialized (
    select * from public.chunks c where c.subject_code = p_subject_code
  )
  select sc.id, sc.doc_title, sc.url, sc.page_from, sc.page_to, sc.content,
         1 - (sc.embedding operator(extensions.<=>) query_embedding) as similarity
  from subject_chunks sc
  order by sc.embedding operator(extensions.<=>) query_embedding
  limit match_count;
$function$;

REVOKE ALL ON FUNCTION "public"."match_chunks"(extensions.vector, text, integer) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.match_subjects (
  query_embedding extensions.vector,
  candidate_count integer           DEFAULT 50,
  subject_count   integer           DEFAULT 5
)
  RETURNS TABLE (
    subject_code text,
    title        text,
    score        double precision,
    top_chunk_id bigint
  )
  LANGUAGE sql
  STABLE
  SET search_path TO ''
  SET "hnsw.ef_search" TO '100'
  AS $function$
  with nearest as (
    select c.id, c.subject_code,
           1 - (c.embedding operator(extensions.<=>) query_embedding) as similarity
    from public.chunks c
    order by c.embedding operator(extensions.<=>) query_embedding
    limit candidate_count
  ),
  ranked as (
    select n.*, row_number() over (partition by n.subject_code order by n.similarity desc) as rn
    from nearest n
  )
  select r.subject_code, s.title,
         sum(r.similarity) filter (where r.rn <= 3) as score,
         (array_agg(r.id order by r.similarity desc))[1] as top_chunk_id
  from ranked r
  join public.subjects s on s.code = r.subject_code
  group by r.subject_code, s.title
  order by score desc
  limit subject_count;
$function$;

REVOKE ALL ON FUNCTION "public"."match_subjects"(extensions.vector, integer, integer) FROM PUBLIC, "anon", "authenticated";

ALTER TABLE "public"."messages"
  ADD CONSTRAINT "messages_session_id_fkey" FOREIGN KEY (session_id) REFERENCES public.sessions(id) ON DELETE CASCADE;

ALTER TABLE "public"."chunks"
  ADD CONSTRAINT "chunks_subject_code_fkey" FOREIGN KEY (subject_code) REFERENCES public.subjects(code) ON DELETE CASCADE;

ALTER TABLE "public"."sessions"
  ADD CONSTRAINT "sessions_subject_code_fkey" FOREIGN KEY (subject_code) REFERENCES public.subjects(code) ON DELETE SET NULL;

CREATE INDEX chunks_embedding_idx ON public.chunks USING hnsw (embedding extensions.vector_cosine_ops);

CREATE INDEX chunks_subject_code_idx ON public.chunks USING btree (subject_code);

CREATE INDEX messages_session_id_id_idx ON public.messages USING btree (session_id, id);

CREATE INDEX sessions_client_id_updated_at_idx ON public.sessions USING btree (client_id, updated_at DESC);

CREATE INDEX sessions_subject_code_idx ON public.sessions USING btree (subject_code);

COMMENT ON EXTENSION "vector" IS 'vector data type and ivfflat and hnsw access methods';

REVOKE ALL ON FUNCTION "public"."match_chunks"(extensions.vector, text, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."match_chunks"(extensions.vector, text, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."match_chunks"(extensions.vector, text, integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."match_subjects"(extensions.vector, integer, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."match_subjects"(extensions.vector, integer, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."match_subjects"(extensions.vector, integer, integer) TO "service_role";

REVOKE ALL ON SEQUENCE "public"."chunks_id_seq" FROM "anon";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."chunks_id_seq" TO "anon";

REVOKE ALL ON SEQUENCE "public"."chunks_id_seq" FROM "authenticated";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."chunks_id_seq" TO "authenticated";

REVOKE ALL ON SEQUENCE "public"."chunks_id_seq" FROM "postgres";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."chunks_id_seq" TO "postgres";

REVOKE ALL ON SEQUENCE "public"."chunks_id_seq" FROM "service_role";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."chunks_id_seq" TO "service_role";

REVOKE ALL ON SEQUENCE "public"."messages_id_seq" FROM "anon";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."messages_id_seq" TO "anon";

REVOKE ALL ON SEQUENCE "public"."messages_id_seq" FROM "authenticated";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."messages_id_seq" TO "authenticated";

REVOKE ALL ON SEQUENCE "public"."messages_id_seq" FROM "postgres";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."messages_id_seq" TO "postgres";

REVOKE ALL ON SEQUENCE "public"."messages_id_seq" FROM "service_role";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."messages_id_seq" TO "service_role";

REVOKE ALL ON TABLE "public"."chunks" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."chunks" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."chunks" TO "service_role";

REVOKE ALL ON TABLE "public"."messages" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."messages" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."messages" TO "service_role";

REVOKE ALL ON TABLE "public"."sessions" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."sessions" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."sessions" TO "service_role";

REVOKE ALL ON TABLE "public"."subjects" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."subjects" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."subjects" TO "service_role";
