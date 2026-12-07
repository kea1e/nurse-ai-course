create table public.modules (
  id text primary key,
  ord integer not null unique check (ord >= 0),
  title text not null,
  minutes integer not null check (minutes > 0),
  summary text not null,
  walkaways integer[] not null check (cardinality(walkaways) > 0 and walkaways <@ array[1,2,3]),
  body_md text not null,
  updated_at timestamptz not null default now()
);

create table public.progress (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  module_id text not null references public.modules(id) on delete cascade,
  step_id text not null check (step_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  done boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, module_id, step_id)
);

create table public.datasets (
  id text primary key,
  filename text not null,
  csv_text text not null
);

create table public.sources (
  id text primary key,
  title text not null,
  publisher text not null,
  url text not null,
  verified_on date not null,
  covers jsonb not null,
  key_points text[] not null
);

create table public.course_pages (
  id text primary key,
  body_md text not null
);

create function public.course_touch_updated_at() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  new.updated_at := case when new is distinct from old then now() else old.updated_at end;
  return new;
end;
$$;

revoke all on function public.course_touch_updated_at() from public, anon, authenticated;
create trigger module_timestamp before update on public.modules
  for each row execute function public.course_touch_updated_at();
create trigger progress_timestamp before update on public.progress
  for each row execute function public.course_touch_updated_at();

alter table public.modules enable row level security;
alter table public.progress enable row level security;
alter table public.datasets enable row level security;
alter table public.sources enable row level security;
alter table public.course_pages enable row level security;

revoke all on public.modules, public.progress, public.datasets, public.sources, public.course_pages
  from public, anon, authenticated;
-- Keep anon's SELECT grant on modules so the REST endpoint returns [] instead of a permissions error.
-- RLS has no anon policy, so it cannot read any module rows.
grant select on public.modules to anon;
grant select on public.modules, public.datasets, public.sources, public.course_pages to authenticated;
grant select, insert, update, delete on public.progress to authenticated;
grant select, insert, update, delete on public.modules, public.progress, public.datasets, public.sources, public.course_pages
  to service_role;

create policy module_read on public.modules for select to authenticated using (true);
create policy dataset_read on public.datasets for select to authenticated using (true);
create policy source_read on public.sources for select to authenticated using (true);
create policy course_page_read on public.course_pages for select to authenticated using (true);
create policy own_progress on public.progress for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
