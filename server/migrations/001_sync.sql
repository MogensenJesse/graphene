-- server/migrations/001_sync.sql
-- Graphene sync, part 1: profiles (with the paid flag), sync scopes (a synced vault now, a shared folder later), the documents in a
-- scope and the images notes use. Everything lives in the `sync` schema, which the Data API does not expose; the only way in is the
-- `public` functions at the bottom. They are `security definer`, read the caller from the sign-in token (`auth.user_id()`) and refuse
-- anyone who is not a member of the scope or whose owner is not on the paid tier, so a modified app gains nothing.
-- Errors use SQLSTATE PTnnn, which the Data API (PostgREST) turns into the HTTP status nnn.

create schema if not exists sync;

create table sync.profiles (
  user_id    text primary key,
  email      text not null,
  -- set by hand while there are no payments; a payment provider flips the same column later
  tier       text not null default 'free' check (tier in ('free', 'paid')),
  created_at timestamptz not null default now()
);

create table sync.scopes (
  id         uuid primary key default gen_random_uuid(),
  owner_id   text not null references sync.profiles (user_id),
  kind       text not null check (kind in ('vault', 'share')),
  name       text not null check (length(name) between 1 and 200),
  -- the last sequence number handed out: every accepted change takes the next one, so a device pulls "everything after n"
  seq        bigint not null default 0,
  created_at timestamptz not null default now()
);

create table sync.members (
  scope_id uuid not null references sync.scopes (id) on delete cascade,
  user_id  text not null references sync.profiles (user_id),
  role     text not null check (role in ('owner', 'editor')),
  primary key (scope_id, user_id)
);
create index members_by_user on sync.members (user_id);

-- One synced thing: a note, a task list, the task index or the folder list. `payload` is JSON text the app versions itself.
-- A delete is a row with deleted = true (a tombstone), never a removed row.
create table sync.docs (
  scope_id   uuid not null references sync.scopes (id) on delete cascade,
  id         text not null,
  kind       text not null check (kind in ('note', 'tasklist', 'taskindex', 'folders')),
  rev        integer not null,
  seq        bigint not null,
  deleted    boolean not null default false,
  payload    text not null,
  updated_by text not null,
  updated_at timestamptz not null default now(),
  primary key (scope_id, id)
);
create index docs_by_seq on sync.docs (scope_id, seq);

-- The revisions a doc had before the current one (the newest 30): the base of a three-way merge, and the history to restore from
create table sync.doc_revs (
  scope_id   uuid not null,
  id         text not null,
  rev        integer not null,
  payload    text not null,
  updated_by text not null,
  updated_at timestamptz not null,
  primary key (scope_id, id, rev),
  foreign key (scope_id, id) references sync.docs (scope_id, id) on delete cascade
);

-- Images, immutable (a name is never reused). Base64 text; moves to object storage when that is verified.
create table sync.blobs (
  scope_id   uuid not null references sync.scopes (id) on delete cascade,
  name       text not null,
  data       text not null,
  created_at timestamptz not null default now(),
  primary key (scope_id, name)
);

-- No policies on purpose: with row-level security on and nothing granted, no role but the owner (the functions below) sees a row
alter table sync.profiles enable row level security;
alter table sync.scopes   enable row level security;
alter table sync.members  enable row level security;
alter table sync.docs     enable row level security;
alter table sync.doc_revs enable row level security;
alter table sync.blobs    enable row level security;

-- ── Checks ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

-- Raises unless `p_user` is signed in, is a member of the scope, and the scope's owner is on the paid tier
create function sync.require_member(p_scope uuid, p_user text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tier text;
begin
  if p_user is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  perform 1 from sync.members where scope_id = p_scope and user_id = p_user;
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  select o.tier into v_tier
    from sync.scopes s join sync.profiles o on o.user_id = s.owner_id
    where s.id = p_scope;
  if v_tier is distinct from 'paid' then
    raise exception 'sync is a paid feature' using errcode = 'PT402';
  end if;
end $$;

-- ── Functions the app calls (POST /rpc/<name>) ───────────────────────────────────────────────────────────────────────────────

-- Makes the caller's profile on first use (a free account) and says what it is
create function public.ensure_profile() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := auth.user_id();
  v_email text := auth.jwt() ->> 'email';
  v_tier  text;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  insert into sync.profiles (user_id, email) values (v_me, coalesce(v_email, ''))
    on conflict (user_id) do update set email = case when excluded.email = '' then sync.profiles.email else excluded.email end
    returning tier into v_tier;
  return jsonb_build_object('user_id', v_me, 'tier', v_tier);
end $$;

-- A new synced vault of the caller's, who must be on the paid tier. Gives its id.
create function public.create_vault(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := auth.user_id();
  v_tier text;
  v_id   uuid;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  select tier into v_tier from sync.profiles where user_id = v_me;
  if v_tier is distinct from 'paid' then
    raise exception 'sync is a paid feature' using errcode = 'PT402';
  end if;
  insert into sync.scopes (owner_id, kind, name) values (v_me, 'vault', p_name) returning id into v_id;
  insert into sync.members (scope_id, user_id, role) values (v_id, v_me, 'owner');
  return v_id;
end $$;

-- The scopes the caller belongs to. Works on a free account too (it only lists), so the app can say what is paused.
create function public.list_scopes() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'kind', s.kind, 'name', s.name, 'role', m.role, 'head', s.seq) order by s.created_at), '[]'::jsonb)
    from sync.members m join sync.scopes s on s.id = m.scope_id
    where m.user_id = auth.user_id()
$$;

-- The docs that changed after `p_since`, oldest first, about 4 MB at most per call (one doc is always sent). `more` says to call again
-- with the last `seq` of the docs. A change is never missed: every accepted change takes a higher seq, even a delete.
create function public.pull(p_scope uuid, p_since bigint default 0, p_limit integer default 200) returns jsonb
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
      select q.*, sum(length(q.payload)) over (order by q.seq) as run
        from (select id, kind, rev, seq, deleted, payload, updated_by
                from sync.docs
                where scope_id = p_scope and seq > p_since
                order by seq limit least(greatest(p_limit, 1), 500)) q
    ) x
    where x.run - length(x.payload) < 4000000;
  return jsonb_build_object('docs', v_docs, 'head', v_head, 'more', coalesce(v_last, p_since) < v_head);
end $$;

-- Applies changes [{ id, kind, base_rev, payload, deleted }] in one go, one at a time per scope. A change is accepted when `base_rev` is
-- the doc's current revision (0 for a new doc); otherwise it comes back in `conflicts` with the server's copy, and the app merges and
-- pushes again. Gives { accepted: [{ id, rev, seq }], conflicts: [{ id, rev, seq, deleted, payload }], head }.
create function public.push(p_scope uuid, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me        text := auth.user_id();
  v_n         bigint;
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
    raise exception 'changes must be a list of at most 500' using errcode = 'PT400';
  end if;
  -- the lock makes pushes to one scope take turns, so the seq numbers have no gaps in order
  select seq into v_n from sync.scopes where id = p_scope for update;
  for v_c in select * from jsonb_array_elements(p_changes) loop
    v_id := v_c ->> 'id';
    v_kind := v_c ->> 'kind';
    v_base := coalesce((v_c ->> 'base_rev')::integer, 0);
    v_payload := coalesce(v_c ->> 'payload', '');
    v_deleted := coalesce((v_c ->> 'deleted')::boolean, false);
    if v_id is null or length(v_id) > 200 or v_kind not in ('note', 'tasklist', 'taskindex', 'folders')
       or length(v_payload) > 6000000 then
      raise exception 'bad change' using errcode = 'PT400';
    end if;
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
      delete from sync.doc_revs where scope_id = p_scope and id = v_id and rev <= v_d.rev - 30;
      v_accepted := v_accepted || jsonb_build_object('id', v_id, 'rev', v_d.rev + 1, 'seq', v_n);
    else
      v_conflicts := v_conflicts || jsonb_build_object(
        'id', v_id, 'rev', v_d.rev, 'seq', v_d.seq, 'deleted', v_d.deleted, 'payload', v_d.payload);
    end if;
  end loop;
  update sync.scopes set seq = v_n where id = p_scope;
  return jsonb_build_object('accepted', v_accepted, 'conflicts', v_conflicts, 'head', v_n);
end $$;

-- A doc as it was at revision `p_rev` (the base of a three-way merge), or null when that revision is gone
create function public.get_rev(p_scope uuid, p_id text, p_rev integer) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_payload text;
begin
  perform sync.require_member(p_scope, auth.user_id());
  select payload into v_payload from sync.docs where scope_id = p_scope and id = p_id and rev = p_rev;
  if found then
    return v_payload;
  end if;
  select payload into v_payload from sync.doc_revs where scope_id = p_scope and id = p_id and rev = p_rev;
  return v_payload;
end $$;

-- Which of these image names the scope does not have yet
create function public.missing_blobs(p_scope uuid, p_names text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sync.require_member(p_scope, auth.user_id());
  return (select coalesce(jsonb_agg(n), '[]'::jsonb)
            from unnest(p_names) as n
            where not exists (select 1 from sync.blobs b where b.scope_id = p_scope and b.name = n));
end $$;

-- Stores an image (base64) once; a name that exists is kept as it is, since images are immutable
create function public.put_blob(p_scope uuid, p_name text, p_data text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform sync.require_member(p_scope, auth.user_id());
  if p_name !~ '^[A-Za-z0-9._-]{1,128}$' or length(p_data) > 8000000 then
    raise exception 'bad image' using errcode = 'PT400';
  end if;
  insert into sync.blobs (scope_id, name, data) values (p_scope, p_name, p_data) on conflict do nothing;
end $$;

create function public.get_blob(p_scope uuid, p_name text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sync.require_member(p_scope, auth.user_id());
  return (select data from sync.blobs where scope_id = p_scope and name = p_name);
end $$;

-- Only a signed-in user may call them (functions are open to everyone by default)
revoke all on function sync.require_member(uuid, text) from public;
revoke all on function public.ensure_profile() from public;
revoke all on function public.create_vault(text) from public;
revoke all on function public.list_scopes() from public;
revoke all on function public.pull(uuid, bigint, integer) from public;
revoke all on function public.push(uuid, jsonb) from public;
revoke all on function public.get_rev(uuid, text, integer) from public;
revoke all on function public.missing_blobs(uuid, text[]) from public;
revoke all on function public.put_blob(uuid, text, text) from public;
revoke all on function public.get_blob(uuid, text) from public;
grant execute on function public.ensure_profile() to authenticated;
grant execute on function public.create_vault(text) to authenticated;
grant execute on function public.list_scopes() to authenticated;
grant execute on function public.pull(uuid, bigint, integer) to authenticated;
grant execute on function public.push(uuid, jsonb) to authenticated;
grant execute on function public.get_rev(uuid, text, integer) to authenticated;
grant execute on function public.missing_blobs(uuid, text[]) to authenticated;
grant execute on function public.put_blob(uuid, text, text) to authenticated;
grant execute on function public.get_blob(uuid, text) to authenticated;
