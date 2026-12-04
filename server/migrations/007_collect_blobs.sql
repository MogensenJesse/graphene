-- server/migrations/007_collect_blobs.sql
-- The server collects the pictures no note uses any more (plan 05 P3). The app's own sweep only removes a picture's file on the device, so
-- the copy in `sync.blobs` stayed and counted against the 250 MB until the vault was deleted.
--
-- A picture goes when ALL of these hold: it is one of the app's own names (ten characters, a dot, an extension: what `saveImage` makes);
-- it is older than 30 days (a note that uses it may still be on a device that has not synced); no live note's text names it, nor does any
-- kept older version of a live note (so Version history can still show it); and nobody asked for it in the last 30 days (`missing_blobs`
-- is what a device calls just before it sends a note with pictures, so a picture a device is about to use is never taken from under it).
-- A deleted note counts for nothing: its pictures go 30 days after the delete. Names are looked for the way the app's own sweep does,
-- as bare text, not only in a link, and without regard to case.
--
-- Who calls it: the app, after a sync, at most every 12 hours per vault (`collected_at` is the same limit on this side, so a modified app
-- cannot make the server read the whole vault again and again). It does nothing when no picture is old enough.

alter table sync.blobs
  -- when a picture was last asked for (or stored): `created_at` is never moved, this is
  add column seen_at timestamptz not null default now();
alter table sync.scopes
  add column collected_at timestamptz;

-- As in 003, and a name that is asked for is marked as seen (at most once a day per picture, so a busy note costs no writes)
create or replace function public.missing_blobs(p_scope uuid, p_names text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform sync.require_member(p_scope, auth.user_id());
  if cardinality(p_names) > 5000 then
    raise exception 'at most 5000 names' using errcode = 'PT400';
  end if;
  update sync.blobs set seen_at = now()
    where scope_id = p_scope and name = any (p_names) and seen_at < now() - interval '1 day';
  return (select coalesce(jsonb_agg(n), '[]'::jsonb)
            from unnest(p_names) as n
            where not exists (select 1 from sync.blobs b where b.scope_id = p_scope and b.name = n));
end $$;

-- The new `put_blob` row starts with `seen_at = now()` by default, so nothing else changes there.

create function public.collect_blobs(p_scope uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_owner text;
  v_last  timestamptz;
  v_used  text[];
  v_n     integer;
  v_freed bigint;
begin
  perform sync.require_member(p_scope, auth.user_id());
  select owner_id into v_owner from sync.scopes where id = p_scope;
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  -- the owner's row first, as in every function that changes what is stored: a push cannot add a reference while this decides
  perform 1 from sync.profiles where user_id = v_owner for update;
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  select collected_at into v_last from sync.scopes where id = p_scope;
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  if v_last is not null and v_last > now() - interval '12 hours' then
    return jsonb_build_object('skipped', true, 'removed', 0, 'freed', 0);
  end if;
  update sync.scopes set collected_at = now() where id = p_scope;

  -- nothing old enough: do not read the notes at all
  if not exists (select 1 from sync.blobs b
                  where b.scope_id = p_scope and greatest(b.created_at, b.seen_at) < now() - interval '30 days'
                    and b.name ~ '^[A-Za-z0-9_-]{10}\.[A-Za-z0-9_]+$') then
    return jsonb_build_object('skipped', false, 'removed', 0, 'freed', 0);
  end if;

  -- the ten characters before a dot and an extension, in every live note's text and every kept older version of one (the lookahead
  -- does not use the extension up, so `a.b.png` names both `a` and `b` when they are ten characters long)
  select coalesce(array_agg(distinct lower(x.m[1])), '{}') into v_used
    from (select regexp_matches(s.payload, '([A-Za-z0-9_-]{10})(?=\.[A-Za-z0-9_]+)', 'g') as m
            from (select d.payload from sync.docs d
                   where d.scope_id = p_scope and d.kind = 'note' and not d.deleted
                  union all
                  select r.payload from sync.doc_revs r
                   where r.scope_id = p_scope
                     and exists (select 1 from sync.docs d
                                  where d.scope_id = r.scope_id and d.id = r.id and d.kind = 'note' and not d.deleted)) s) x;

  with gone as (
    delete from sync.blobs b
     where b.scope_id = p_scope
       and greatest(b.created_at, b.seen_at) < now() - interval '30 days'
       and b.name ~ '^[A-Za-z0-9_-]{10}\.[A-Za-z0-9_]+$'
       and not (lower(split_part(b.name, '.', 1)) = any (v_used))
     returning octet_length(b.data) + sync.row_overhead() as cost)
  select count(*), coalesce(sum(cost), 0) into v_n, v_freed from gone;
  update sync.profiles set used_bytes = greatest(used_bytes - v_freed, 0) where user_id = v_owner;
  return jsonb_build_object('skipped', false, 'removed', v_n, 'freed', v_freed);
end $$;

revoke all on function public.collect_blobs(uuid) from public;
grant execute on function public.collect_blobs(uuid) to authenticated;
