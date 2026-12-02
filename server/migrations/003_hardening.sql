-- server/migrations/003_hardening.sql
-- Graphene sync, part 3: limits against abuse (plan 04, A4; the review that led to them is in server/README.md).
--
-- The functions already had caps on the size of one push and one doc. What was missing: a row cost nothing in the storage limit (a million
-- empty tombstones were free), a push could ask for the same doc twice and got whole 6 MB docs back as conflicts, `pull` read every doc
-- it looked at in full, an account could make any number of vaults, and nothing slowed a client that pushes in a loop.

-- ── What a row costs ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A doc, a kept revision and an image count their text plus this much (the row and its index entries take that in the database), so
-- many tiny rows cannot use the database up while the byte count stays small. Change it here and run the `update` at the end again.
create function sync.row_overhead() returns integer
language sql immutable set search_path = '' as 'select 256';
revoke all on function sync.row_overhead() from public;

create or replace function sync.recount(p_owner text) returns bigint
language sql stable set search_path = '' as $$
  select coalesce((select sum(octet_length(d.payload) + sync.row_overhead()) from sync.docs d
                     join sync.scopes s on s.id = d.scope_id where s.owner_id = p_owner), 0)
       + coalesce((select sum(octet_length(r.payload) + sync.row_overhead()) from sync.doc_revs r
                     join sync.scopes s on s.id = r.scope_id where s.owner_id = p_owner), 0)
       + coalesce((select sum(octet_length(b.data) + sync.row_overhead()) from sync.blobs b
                     join sync.scopes s on s.id = b.scope_id where s.owner_id = p_owner), 0)
$$;

create or replace function sync.doc_bytes(p_scope uuid, p_id text) returns bigint
language sql stable set search_path = '' as $$
  select coalesce((select octet_length(payload) + sync.row_overhead() from sync.docs where scope_id = p_scope and id = p_id), 0)
       + coalesce((select sum(octet_length(payload) + sync.row_overhead()) from sync.doc_revs where scope_id = p_scope and id = p_id), 0)
$$;

-- ── The push rate ────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Per owner, in a window of one minute that starts at the first push after the last one ended: 120 pushes and 100 MB (the app sends a
-- push every few seconds while someone types, and at most 3 MB each, so a person never gets near it). A push that is refused for
-- any reason is rolled back, counter included, so only pushes that worked are counted.
alter table sync.profiles
  add column push_window timestamptz,
  add column push_count  integer not null default 0,
  add column push_bytes  bigint  not null default 0;

-- ── Push ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- As in 002, with: a doc id of letters, digits, _ and - (at most 64: what the app makes), one change per doc in a push, conflicts
-- that give only { id, rev, seq } (the app pulls the server copy itself, and 500 conflicts used to send back up to 3 GB), the rate
-- window (PT429) and the row cost.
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

-- ── Pull ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- As in 001, but the 4 MB window is counted in bytes with `octet_length`, which for a stored text reads its size without unpacking it.
-- `length` unpacked and scanned every doc it looked at (up to 500 of 6 MB) to send back 4 MB.
create or replace function public.pull(p_scope uuid, p_since bigint default 0, p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_head bigint;
  v_docs jsonb;
  v_last bigint;
begin
  perform sync.require_member(p_scope, auth.user_id());
  select seq into v_head from sync.scopes where id = p_scope;
  select coalesce(jsonb_agg(to_jsonb(x) - 'run' order by x.seq), '[]'::jsonb), max(x.seq) into v_docs, v_last
    from (
      select q.*, sum(octet_length(q.payload)) over (order by q.seq) as run
        from (select id, kind, rev, seq, deleted, payload, updated_by
                from sync.docs
                where scope_id = p_scope and seq > p_since
                order by seq limit least(greatest(p_limit, 1), 500)) q
    ) x
    where x.run - octet_length(x.payload) < 4000000;
  return jsonb_build_object('docs', v_docs, 'head', v_head, 'more', coalesce(v_last, p_since) < v_head);
end $$;

-- ── Images ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- At most 5000 names in one question (the app asks for the images of one note), and an image costs its row too
create or replace function public.missing_blobs(p_scope uuid, p_names text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sync.require_member(p_scope, auth.user_id());
  if cardinality(p_names) > 5000 then
    raise exception 'at most 5000 names' using errcode = 'PT400';
  end if;
  return (select coalesce(jsonb_agg(n), '[]'::jsonb)
            from unnest(p_names) as n
            where not exists (select 1 from sync.blobs b where b.scope_id = p_scope and b.name = n));
end $$;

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
  select used_bytes, quota_bytes into v_used, v_quota from sync.profiles where user_id = v_owner for update;
  if v_used + v_cost > v_quota then
    raise exception 'storage limit reached' using errcode = 'PT413';
  end if;
  insert into sync.blobs (scope_id, name, data) values (p_scope, p_name, p_data) on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    update sync.profiles set used_bytes = used_bytes + v_cost where user_id = v_owner;
  end if;
end $$;

-- ── Vaults ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- At most 20 synced vaults per account. The profile row is locked while the vaults are counted, so two calls at once cannot both pass.
create or replace function public.create_vault(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := auth.user_id();
  v_tier text;
  v_id   uuid;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  select tier into v_tier from sync.profiles where user_id = v_me for update;
  if v_tier is distinct from 'paid' then
    raise exception 'sync is a paid feature' using errcode = 'PT402';
  end if;
  if (select count(*) from sync.scopes where owner_id = v_me and kind = 'vault') >= 20 then
    raise exception 'at most 20 synced vaults' using errcode = 'PT400';
  end if;
  insert into sync.scopes (owner_id, kind, name) values (v_me, 'vault', p_name) returning id into v_id;
  insert into sync.members (scope_id, user_id, role) values (v_id, v_me, 'owner');
  return v_id;
end $$;

-- As in 002, but it takes the same locks as a push, in the same order (the vault, then the owner's counters). Without them a push
-- to another vault of the same owner could commit between the recount and the update, and its bytes would be lost from the counter.
create or replace function public.delete_vault(p_scope uuid) returns void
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
  perform 1 from sync.scopes where id = p_scope for update;
  perform 1 from sync.profiles where user_id = v_me for update;
  delete from sync.scopes where id = p_scope; -- members, docs, revisions and images go with it (on delete cascade)
  update sync.profiles set used_bytes = sync.recount(v_me) where user_id = v_me;
end $$;

-- Everyone's counter again, with the row cost
update sync.profiles set used_bytes = sync.recount(user_id);
