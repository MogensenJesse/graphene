-- server/migrations/005_delete_account.sql
-- Graphene sync, part 5: a person can leave, and a push or an image that loses a race against a delete is refused cleanly.
--
-- `delete_account()` removes everything the caller has on the server: the vaults they own (and with them every doc, kept revision and
-- image), their place in other people's vaults, their profile, and the sign-in account itself (the `neon_auth` user, which takes the
-- sessions with it), so the address can be used to sign up again as a new, empty account. Neon Auth's own `delete-user` is switched off (it
-- answers 404 to a signed-in session, checked 2026-12-03) and the app has no key for the admin API, so the function does it. The notes on
-- the person's devices are not touched: this only removes the server's copy.
-- A vault that other people are members of cannot go with the account (sharing, phase D): the call is refused with PT409 until the
-- person has stopped sharing it.
--
-- A sign-in token lives 15 minutes, so a device that still holds one could call `ensure_profile` after the account is gone and make an empty
-- profile (with the address) again. The id of a deleted account is kept for a day in `sync.deleted_users`, and `ensure_profile` refuses it.
--
-- F9 (plan 05): a push or an image that has passed `require_member` and then waits on the vault's row while `delete_vault` (or
-- `delete_account`) deletes it found the row gone and failed on a null or a foreign key (400 or 409). Now it says PT403, like any call for
-- a vault that is not there.

create table sync.deleted_users (
  user_id    text primary key,
  deleted_at timestamptz not null default now()
);
alter table sync.deleted_users enable row level security; -- no policies, as the other tables: only the functions reach it

-- ── The account ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

create function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := auth.user_id();
  v_email text;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  -- the same locks as a push or `delete_vault`, in the same order: the vaults (by id), then the owner's profile row. A push that is
  -- running finishes first; one that arrives later finds the vault gone (PT403).
  perform 1 from sync.scopes where owner_id = v_me order by id for update;
  perform 1 from sync.profiles where user_id = v_me for update;
  if exists (select 1 from sync.scopes s join sync.members m on m.scope_id = s.id where s.owner_id = v_me and m.user_id <> v_me) then
    raise exception 'stop sharing your vaults first' using errcode = 'PT409';
  end if;
  delete from sync.scopes where owner_id = v_me;  -- members, docs, revisions and images go with it (on delete cascade)
  delete from sync.members where user_id = v_me;  -- the person's place in vaults of others
  delete from sync.profiles where user_id = v_me;
  select email into v_email from neon_auth."user" where id::text = v_me;
  delete from neon_auth."user" where id::text = v_me; -- the sessions and linked accounts go with it (on delete cascade)
  if v_email is not null then
    -- a code that was asked for and not used yet
    delete from neon_auth.verification
      where identifier in ('sign-in-otp-' || v_email, 'email-verification-otp-' || v_email, 'forget-password-otp-' || v_email);
  end if;
  insert into sync.deleted_users (user_id) values (v_me) on conflict do nothing;
  delete from sync.deleted_users where deleted_at < now() - interval '1 day';
end $$;

revoke all on function public.delete_account() from public;
grant execute on function public.delete_account() to authenticated;

-- As in 002, and an account that was deleted does not come back through a token that is still valid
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
  if exists (select 1 from sync.deleted_users where user_id = v_me) then
    raise exception 'this account was deleted' using errcode = 'PT401';
  end if;
  insert into sync.profiles (user_id, email) values (v_me, coalesce(v_email, ''))
    on conflict (user_id) do update set email = case when excluded.email = '' then sync.profiles.email else excluded.email end
    returning tier, used_bytes, quota_bytes into v_tier, v_used, v_quota;
  return jsonb_build_object('user_id', v_me, 'tier', v_tier, 'used_bytes', v_used, 'quota_bytes', v_quota);
end $$;

-- ── F9: a vault that is gone ─────────────────────────────────────────────────────────────────────────────────────────────────
-- As in 003, with one line more after the lock on the vault's row: when the row was deleted while this waited for the lock, the select
-- finds nothing and the call says PT403 instead of failing on a null (SQLSTATE 23502 came out as 400).
create or replace function public.push(p_scope uuid, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me        text := auth.user_id();
  v_n         bigint;
  v_owner     text;
  v_used      bigint;
  v_quota     bigint;
  v_window    timestamptz;
  v_count     integer;
  v_bytes     bigint;
  v_size      bigint;
  v_delta     bigint := 0;
  v_grow      bigint := 0;
  v_step      bigint;
  v_exempt    boolean;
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
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) > 500 then
    raise exception 'changes must be a list of at most 500, 16 MB in all' using errcode = 'PT400';
  end if;
  v_size := octet_length(p_changes::text);
  if v_size > 16000000 then
    raise exception 'changes must be a list of at most 500, 16 MB in all' using errcode = 'PT400';
  end if;
  if (select count(distinct c ->> 'id') from jsonb_array_elements(p_changes) c) <> jsonb_array_length(p_changes) then
    raise exception 'every change needs an id of its own' using errcode = 'PT400';
  end if;
  -- the lock makes pushes to one scope take turns, so the seq numbers have no gaps in order; then the owner's counters (always in this order)
  select seq, owner_id into v_n, v_owner from sync.scopes where id = p_scope for update;
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  select used_bytes, quota_bytes, push_window, push_count, push_bytes
    into v_used, v_quota, v_window, v_count, v_bytes from sync.profiles where user_id = v_owner for update;
  if v_window is null or v_window <= now() - interval '1 minute' then
    v_window := now();
    v_count := 0;
    v_bytes := 0;
  end if;
  if v_count >= 120 or v_bytes + v_size > 100000000 then
    raise exception 'too many changes just now, try again in a minute' using errcode = 'PT429';
  end if;
  for v_c in select * from jsonb_array_elements(p_changes) loop
    v_id := v_c ->> 'id';
    v_kind := v_c ->> 'kind';
    v_base := coalesce((v_c ->> 'base_rev')::integer, 0);
    v_payload := coalesce(v_c ->> 'payload', '');
    v_deleted := coalesce((v_c ->> 'deleted')::boolean, false);
    if v_id is null or v_id !~ '^[A-Za-z0-9_-]{1,64}$' or v_kind not in ('note', 'tasklist', 'taskindex', 'folders')
       or octet_length(v_payload) > 6000000 then
      raise exception 'bad change' using errcode = 'PT400';
    end if;
    v_before := sync.doc_bytes(p_scope, v_id);
    v_exempt := false;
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
      v_exempt := v_deleted;
    else
      v_conflicts := v_conflicts || jsonb_build_object('id', v_id, 'rev', v_d.rev, 'seq', v_d.seq);
    end if;
    v_step := sync.doc_bytes(p_scope, v_id) - v_before;
    v_delta := v_delta + v_step;
    if not v_exempt then
      v_grow := v_grow + v_step;
    end if;
  end loop;
  -- A push that frees space is never refused, and neither is the delete of a doc: it keeps the last live text as a revision (for the
  -- Trash), which costs one row more, and an account at its limit must still be able to delete. Any other push that would take more
  -- than is left stores nothing (the exception undoes it all).
  if v_grow > 0 and v_used + v_delta > v_quota then
    raise exception 'storage limit reached' using errcode = 'PT413';
  end if;
  update sync.profiles
    set used_bytes = greatest(v_used + v_delta, 0), push_window = v_window, push_count = v_count + 1, push_bytes = v_bytes + v_size
    where user_id = v_owner;
  update sync.scopes set seq = v_n where id = p_scope;
  return jsonb_build_object('accepted', v_accepted, 'conflicts', v_conflicts, 'head', v_n);
end $$;

-- As in 003, with the same two looks as `push`: the owner's row may be gone, and the vault may have been deleted while this waited for
-- the owner's lock. Every delete takes that lock first, so once this holds it the vault stays until the image is stored.
create or replace function public.put_blob(p_scope uuid, p_name text, p_data text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_owner text;
  v_used  bigint;
  v_quota bigint;
  v_cost  bigint;
  v_rows  integer;
begin
  perform sync.require_member(p_scope, auth.user_id());
  if p_name !~ '^[A-Za-z0-9._-]{1,128}$' or p_data is null or octet_length(p_data) > 8000000 then
    raise exception 'bad image' using errcode = 'PT400';
  end if;
  if exists (select 1 from sync.blobs where scope_id = p_scope and name = p_name) then
    return;
  end if;
  v_cost := octet_length(p_data) + sync.row_overhead();
  select owner_id into v_owner from sync.scopes where id = p_scope;
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  select used_bytes, quota_bytes into v_used, v_quota from sync.profiles where user_id = v_owner for update;
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  perform 1 from sync.scopes where id = p_scope;
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  if v_used + v_cost > v_quota then
    raise exception 'storage limit reached' using errcode = 'PT413';
  end if;
  insert into sync.blobs (scope_id, name, data) values (p_scope, p_name, p_data) on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    update sync.profiles set used_bytes = used_bytes + v_cost where user_id = v_owner;
  end if;
end $$;
