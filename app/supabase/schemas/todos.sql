-- Connection test table (temporary — drop once the real schema is in).
create table public.todos (
  id bigint primary key generated always as identity,
  title text not null
);

grant select on public.todos to anon;

alter table public.todos enable row level security;

create policy "anyone can read todos"
on public.todos
for select to anon
using (true);
