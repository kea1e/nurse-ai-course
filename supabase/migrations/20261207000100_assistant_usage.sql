create table public.assistant_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  primary key (user_id, created_at)
);

alter table public.assistant_usage enable row level security;
revoke all on public.assistant_usage from public, anon, authenticated;
grant select, insert, update on public.assistant_usage to service_role;

-- Reserve a slot before fetching the model. Per-user transactions serialize
-- count + insert across function instances. Null means the quota is exhausted.
create function public.reserve_assistant_usage(p_user_id uuid)
returns timestamptz
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  t timestamptz;
  last_hour bigint;
  last_day bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('nurse-assistant:' || p_user_id::text, 0));
  t := clock_timestamp();
  select count(*) filter (where created_at > t - interval '1 hour'), count(*)
    into last_hour, last_day
    from public.assistant_usage
    where user_id = p_user_id and created_at > t - interval '24 hours';
  if last_hour >= 30 or last_day >= 200 then
    return null;
  end if;
  insert into public.assistant_usage (user_id, created_at) values (p_user_id, t);
  return t;
end;
$$;

revoke all on function public.reserve_assistant_usage(uuid) from public, anon, authenticated;
grant execute on function public.reserve_assistant_usage(uuid) to service_role;
