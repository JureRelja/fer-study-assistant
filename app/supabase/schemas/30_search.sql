-- Step 1: rank subjects for a question.
-- Takes the nearest `candidate_count` chunks (HNSW), scores each subject by the sum
-- of its 3 best similarities, returns the top `subject_count` subjects.
create function public.match_subjects(
  query_embedding extensions.vector(1024),
  candidate_count int default 50,
  subject_count   int default 5
)
returns table (subject_code text, title text, score double precision, top_chunk_id bigint)
language sql
stable
security invoker
set search_path = ''
set hnsw.ef_search = 100
as $$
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
$$;

-- Step 2: search inside the chosen subject.
-- Exact scan over that subject's chunks (materialized filter, so the HNSW index
-- can't post-filter results away). Subjects have at most a few thousand chunks.
create function public.match_chunks(
  query_embedding extensions.vector(1024),
  p_subject_code  text,
  match_count     int default 8
)
returns table (id bigint, doc_title text, url text, page_from int, page_to int, content text, similarity double precision)
language sql
stable
security invoker
set search_path = ''
as $$
  with subject_chunks as materialized (
    select * from public.chunks c where c.subject_code = p_subject_code
  )
  select sc.id, sc.doc_title, sc.url, sc.page_from, sc.page_to, sc.content,
         1 - (sc.embedding operator(extensions.<=>) query_embedding) as similarity
  from subject_chunks sc
  order by sc.embedding operator(extensions.<=>) query_embedding
  limit match_count;
$$;

revoke execute on function public.match_subjects(extensions.vector, int, int) from public, anon, authenticated;
revoke execute on function public.match_chunks(extensions.vector, text, int) from public, anon, authenticated;
grant execute on function public.match_subjects(extensions.vector, int, int) to service_role;
grant execute on function public.match_chunks(extensions.vector, text, int) to service_role;
