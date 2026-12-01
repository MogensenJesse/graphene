-- server/migrations/002_quota.sql
-- Graphene sync, part 2: a storage limit per account, and a byte cap on the old revisions a doc keeps.
--
-- The limit is the owner's: a vault counts for the person who made it, a shared folder (later) for the person who shares it. It counts
-- everything stored: the current text of each doc, its kept old revisions and the images. `profiles.used_bytes` is kept by the functions
-- below as they store and prune (checked against `sync.recount` by server/tests/sync.test.sql); a push that would go over the limit
-- stores nothing (PT413). A change that frees space is never refused, so a person over the limit can delete their way back under it.
--
-- Old revisions are what a three-way merge starts from, so they are not thinned by age (a device that synced a note five minutes ago
-- must still find that revision). Instead a doc keeps its newest 30 revisions, and the newest 5 always, and beyond those only as many as
-- fit in 1 MB, so one big note edited many times cannot use the whole limit.

alter table sync.profiles
  add column quota_bytes bigint not null default 262144000, -- 250 MB
  add column used_bytes  bigint not null default 0;

-- What an owner stores, counted from the tables (the truth that used_bytes is checked against)
create function sync.recount(p_owner text) returns bigint
language sql stable set search_path = '' as $$
  select coalesce((select sum(octet_length(d.payload)) from sync.docs d
                     join sync.scopes s on s.id = d.scope_id where s.owner_id = p_owner), 0)
       + coalesce((select sum(octet_length(r.payload)) from sync.doc_revs r
                     join sync.scopes s on s.id = r.scope_id where s.owner_id = p_owner), 0)
       + coalesce((select sum(octet_length(b.data)) from sync.blobs b
                     join sync.scopes s on s.id = b.scope_id where s.owner_id = p_owner), 0)
$$;

-- What one doc takes: its text and its kept revisions
create function sync.doc_bytes(p_scope uuid, p_id text) returns bigint
language sql stable set search_path = '' as $$
  select coalesce((select octet_length(payload) from sync.docs where scope_id = p_scope and id = p_id), 0)
       + coalesce((select sum(octet_length(payload)) from sync.doc_revs where scope_id = p_scope and id = p_id), 0)
$$;

update sync.profiles set used_bytes = sync.recount(user_id);

revoke all on function sync.recount(text) from public;
revoke all on function sync.doc_bytes(uuid, text) from public;

-- The same as before, and what the account uses and may use
create or replace function public.ensure_profile() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := auth.user_id();
  v_email text := auth.jwt() ->> 'email';
  v_tier  text;
  v_used  bigint;
  v_quota bigint;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  insert into sync.profiles (user_id, email) values (v_me, coalesce(v_email, ''))
    on conflict (user_id) do update set email = case when excluded.email = '' then sync.profiles.email else excluded.email end
    returning tier, used_bytes, quota_bytes into v_tier, v_used, v_quota;
  return jsonb_build_object('user_id', v_me, 'tier', v_tier, 'used_bytes', v_used, 'quota_bytes', v_quota);
end $$;

-- As in 001, with: the whole push at most 16 MB, the owner's limit (PT413, nothing stored), and the revision byte cap
create or replace function public.push(p_scope uuid, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me        text := auth.user_id();
  v_n         bigint;
  v_owner     text;
  v_used      bigint;
  v_quota     bigint;
  v_delta     bigint := 0;
  v_before    bigint;
  v_c         jsonb;
  v_d         sync.docs%rowtype;
  v_id        text;
  v_kind      text;
  v_base      integer;
  v_payload   text;
  v_deleted   boolean;
  v_accepted  jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb;
begin
  perform sync.require_member(p_scope, v_me);
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) > 500
     or octet_length(p_changes::text) > 16000000 then
    raise exception 'changes must be a list of at most 500, 16 MB in all' using errcode = 'PT400';
  end if;
  -- the lock makes pushes to one scope take turns, so the seq numbers have no gaps in order; then the owner's counter (always in this order)
  select seq, owner_id into v_n, v_owner from sync.scopes where id = p_scope for update;
  select used_bytes, quota_bytes into v_used, v_quota from sync.profiles where user_id = v_owner for update;
  for v_c in select * from jsonb_array_elements(p_changes) loop
    v_id := v_c ->> 'id';
    v_kind := v_c ->> 'kind';
    v_base := coalesce((v_c ->> 'base_rev')::integer, 0);
    v_payload := coalesce(v_c ->> 'payload', '');
    v_deleted := coalesce((v_c ->> 'deleted')::boolean, false);
    if v_id is null or length(v_id) > 200 or v_kind not in ('note', 'tasklist', 'taskindex', 'folders')
       or octet_length(v_payload) > 6000000 then
      raise exception 'bad change' using errcode = 'PT400';
    end if;
    v_before := sync.doc_bytes(p_scope, v_id);
    select * into v_d from sync.docs where scope_id = p_scope and id = v_id;
    if not found then
      v_n := v_n + 1;
      insert into sync.docs (scope_id, id, kind, rev, seq, deleted, payload, updated_by)
        values (p_scope, v_id, v_kind, 1, v_n, v_deleted, v_payload, v_me);
      v_accepted := v_accepted || jsonb_build_object('id', v_id, 'rev', 1, 'seq', v_n);
    elsif v_d.rev = v_base then
      v_n := v_n + 1;
      insert into sync.doc_revs (scope_id, id, rev, payload, updated_by, updated_at)
        values (v_d.scope_id, v_d.id, v_d.rev, v_d.payload, v_d.updated_by, v_d.updated_at);
      update sync.docs
        set rev = v_d.rev + 1, seq = v_n, deleted = v_deleted, payload = v_payload, updated_by = v_me, updated_at = now()
        where scope_id = p_scope and id = v_id;
      -- the newest 30 revisions ...
      delete from sync.doc_revs where scope_id = p_scope and id = v_id and rev <= v_d.rev - 30;
      -- ... of which the newest 5 always stay and the older ones only while the revisions newer than them are at most 1 MB
      delete from sync.doc_revs r
        where r.scope_id = p_scope and r.id = v_id and r.rev < v_d.rev - 4
          and (select coalesce(sum(octet_length(x.payload)), 0) from sync.doc_revs x
                 where x.scope_id = r.scope_id and x.id = r.id and x.rev > r.rev) > 1048576;
      -- a delete keeps only the last live revision (to restore from the trash, and as the base for a clash with an edit)
      if v_deleted then
        delete from sync.doc_revs where scope_id = p_scope and id = v_id and rev < v_d.rev;
      end if;
      v_accepted := v_accepted || jsonb_build_object('id', v_id, 'rev', v_d.rev + 1, 'seq', v_n);
    else
      v_conflicts := v_conflicts || jsonb_build_object(
        'id', v_id, 'rev', v_d.rev, 'seq', v_d.seq, 'deleted', v_d.deleted, 'payload', v_d.payload);
    end if;
    v_delta := v_delta + sync.doc_bytes(p_scope, v_id) - v_before;
  end loop;
  -- a push that frees space is never refused; one that takes more than is left stores nothing (the exception undoes it all)
  if v_delta > 0 and v_used + v_delta > v_quota then
    raise exception 'storage limit reached' using errcode = 'PT413';
  end if;
  update sync.profiles set used_bytes = greatest(v_used + v_delta, 0) where user_id = v_owner;
  update sync.scopes set seq = v_n where id = p_scope;
  return jsonb_build_object('accepted', v_accepted, 'conflicts', v_conflicts, 'head', v_n);
end $$;

-- As in 001, counted against the owner's limit (an image that exists is kept as it is and costs nothing)
create or replace function public.put_blob(p_scope uuid, p_name text, p_data text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_owner text;
  v_used  bigint;
  v_quota bigint;
  v_rows  integer;
begin
  perform sync.require_member(p_scope, auth.user_id());
  if p_name !~ '^[A-Za-z0-9._-]{1,128}$' or p_data is null or octet_length(p_data) > 8000000 then
    raise exception 'bad image' using errcode = 'PT400';
  end if;
  if exists (select 1 from sync.blobs where scope_id = p_scope and name = p_name) then
    return;
  end if;
  select owner_id into v_owner from sync.scopes where id = p_scope;
  select used_bytes, quota_bytes into v_used, v_quota from sync.profiles where user_id = v_owner for update;
  if v_used + octet_length(p_data) > v_quota then
    raise exception 'storage limit reached' using errcode = 'PT413';
  end if;
  insert into sync.blobs (scope_id, name, data) values (p_scope, p_name, p_data) on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    update sync.profiles set used_bytes = used_bytes + octet_length(p_data) where user_id = v_owner;
  end if;
end $$;

-- Deletes a vault of the caller's from the server, with everything in it (the copy on their devices is not touched). Only the owner, and
-- not behind the paid check: a person whose plan ended can still remove their data and free the space.
create function public.delete_vault(p_scope uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me text := auth.user_id();
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  perform 1 from sync.members where scope_id = p_scope and user_id = v_me and role = 'owner';
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  delete from sync.scopes where id = p_scope; -- members, docs, revisions and images go with it (on delete cascade)
  update sync.profiles set used_bytes = sync.recount(v_me) where user_id = v_me;
end $$;

revoke all on function public.delete_vault(uuid) from public;
grant execute on function public.delete_vault(uuid) to authenticated;
