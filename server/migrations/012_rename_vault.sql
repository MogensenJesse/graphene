-- server/migrations/012_rename_vault.sql
-- A vault renamed on one device keeps its name on the server, so every other device (and a new one that downloads it) shows the old one.
-- `rename_vault` gives the copy on the account the new name; the devices compare it with the last name they saw (`accountName` in
-- config.json) and take it. Depends on 001 to 011. Nothing that exists changes.
--
-- Like `delete_vault` it needs only the owner, not the paid plan: a name costs nothing. A share has its own name and is not renamed here.
-- `seq` does not move: a new name is no change of the notes, and the devices look at it when they start.
--
-- Order of release: this migration goes to the database BEFORE an app that has the call is released. An app that has it, against a
-- database that has not, renames the vault on the device and says the new name did not reach the account.

create function public.rename_vault(p_scope uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := auth.user_id();
  v_name text := btrim(p_name);
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  if v_name is null or length(v_name) not between 1 and 200 then
    raise exception 'a vault name has 1 to 200 characters' using errcode = 'PT400';
  end if;
  update sync.scopes set name = v_name where id = p_scope and owner_id = v_me and kind = 'vault';
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
end $$;

revoke all on function public.rename_vault(uuid, text) from public;
grant execute on function public.rename_vault(uuid, text) to authenticated;
