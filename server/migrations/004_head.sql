-- server/migrations/004_head.sql
-- Cheaper polling (plan 04, C6). A window left open asked for news every two minutes with a full `pull`, which keeps the free plan's database
-- awake. `head` gives only the newest `seq` of a vault, from the vault's own row (one primary-key read after the membership check), so an
-- idle window asks this and runs a sync only when it has moved. The same checks as `pull`: signed in (PT401), a member (PT403), a paid owner (PT402).
create or replace function public.head(p_scope uuid) returns bigint
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sync.require_member(p_scope, auth.user_id());
  return (select seq from sync.scopes where id = p_scope);
end $$;

revoke all on function public.head(uuid) from public;
grant execute on function public.head(uuid) to authenticated;
