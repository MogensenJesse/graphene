-- server/migrations/010_share_trash_activity.sql
-- Plan 04 D5, D6 and D7: what a share's members can get back, what they can see of each other's work, and what they are told when the
-- owner's plan ends. Depends on 001 to 009.
--
-- D7. The owner's plan ended (PT411). Until now a caller of a share whose owner is on the free plan got PT402, "sync is a paid feature", the
-- same as for a caller whose own plan ended, and the app could not tell them apart. For the owner it is still PT402 (their own plan); for
-- every other member it is PT411, which the app takes as "the share is closed": the folder or list becomes the member's own copy (service.ts).
-- A member whose own plan ended still gets PT402 and keeps the mount. Accepting an invitation to a share whose owner lapsed says PT411 too.
--
-- D5. Shared trash. A note that someone deleted (Delete forever, or took out of the share) is a tombstone in `sync.docs`, and `push` keeps
-- the last live revision of it in `sync.doc_revs` (005), for exactly this. `list_deleted` lists those and `purge_deleted` (the owner only)
-- drops that last revision for good. There is no `restore`: the app gets the text with `get_rev` and pushes it with `push` and the
-- tombstone's revision as the base, so the quota, the limits on pushes and the new seq number are the ones every push has.
--
-- D6. Activity. `activity` lists the newest changes of a share with who made them: the current state of each doc and its kept earlier
-- revisions, newest first. Members only; a person is named by the part of their address before the @, as in `list_members` for editors.

-- ── D7 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

create or replace function sync.require_member(p_scope uuid, p_user text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tier  text;
  v_owner text;
begin
  if p_user is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  perform 1 from sync.members where scope_id = p_scope and user_id = p_user;
  if not found then
    if exists (select 1 from sync.gone_members where scope_id = p_scope and user_id = p_user) then
      raise exception 'you are not in this share any more' using errcode = 'PT410';
    end if;
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  select o.tier, s.owner_id into v_tier, v_owner
    from sync.scopes s join sync.profiles o on o.user_id = s.owner_id
    where s.id = p_scope;
  if v_tier is distinct from 'paid' then
    if v_owner = p_user then
      raise exception 'sync is a paid feature' using errcode = 'PT402';
    end if;
    raise exception 'the owner of this share is not on the paid plan any more' using errcode = 'PT411';
  end if;
  select tier into v_tier from sync.profiles where user_id = p_user;
  if v_tier is distinct from 'paid' then
    raise exception 'sync is a paid feature' using errcode = 'PT402';
  end if;
end $$;

-- As in 008, except that an owner who is not on the paid plan is PT411 (the invitation is for someone else's share), not PT402
create or replace function public.accept_invite(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := auth.user_id();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_scope uuid;
  v_tier  text;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  select scope_id into v_scope from sync.invites
    where id = p_id and email = v_email and state = 'open' and created_at > now() - interval '30 days';
  if not found then
    raise exception 'no such invitation' using errcode = 'PT404';
  end if;
  perform 1 from sync.scopes where id = v_scope for update;
  -- looked at again under the lock: it may have been cancelled, or the share stopped, while this waited
  perform 1 from sync.invites where id = p_id and state = 'open';
  if not found then
    raise exception 'no such invitation' using errcode = 'PT404';
  end if;
  select tier into v_tier from sync.profiles where user_id = v_me;
  if v_tier is distinct from 'paid' then
    raise exception 'sync is a paid feature' using errcode = 'PT402';
  end if;
  select o.tier into v_tier from sync.scopes s join sync.profiles o on o.user_id = s.owner_id where s.id = v_scope;
  if v_tier is distinct from 'paid' then
    raise exception 'the owner of this share is not on the paid plan any more' using errcode = 'PT411';
  end if;
  insert into sync.members (scope_id, user_id, role) values (v_scope, v_me, 'editor') on conflict do nothing;
  delete from sync.gone_members where scope_id = v_scope and user_id = v_me;
  update sync.invites set state = 'accepted' where id = p_id;
  return v_scope;
end $$;

-- ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

-- The title in a note's payload, or null: a payload comes from another person and is not trusted to be JSON
create function sync.title_of(p_payload text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  return left(p_payload::jsonb ->> 'title', 200);
exception when others then
  return null;
end $$;
revoke all on function sync.title_of(text) from public;

-- ── D5: the shared trash ─────────────────────────────────────────────────────────────────────────────────────────────────────

-- The deleted notes and lists of a share that can still be had back, newest deletion first:
-- [{ id, kind, rev, from_rev, title, deleted_at, deleted_by, size }]. `rev` is the tombstone's revision (the base of the push that restores it),
-- `from_rev` the revision whose text `get_rev` gives. `deleted_by` is the part of the address before the @. At most `p_limit` (1 to 200).
create function public.list_deleted(p_scope uuid, p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sync.require_member(p_scope, auth.user_id());
  return coalesce((
    select jsonb_agg(s.item order by s.at desc)
      from (select jsonb_build_object(
                     'id', d.id, 'kind', d.kind, 'rev', d.rev, 'from_rev', r.rev, 'title', sync.title_of(r.payload),
                     'deleted_at', d.updated_at, 'deleted_by', split_part(coalesce(p.email, ''), '@', 1),
                     'size', octet_length(r.payload)) as item,
                   d.updated_at as at
              from sync.docs d
              join lateral (select v.rev, v.payload from sync.doc_revs v
                             where v.scope_id = d.scope_id and v.id = d.id and v.payload <> ''
                             order by v.rev desc limit 1) r on true
              left join sync.profiles p on p.user_id = d.updated_by
             where d.scope_id = p_scope and d.deleted and d.kind in ('note', 'tasklist')
             order by d.updated_at desc
             limit least(greatest(coalesce(p_limit, 100), 1), 200)) s
  ), '[]'::jsonb);
end $$;

-- The owner drops the last revision of a deleted doc for good: it is not in `list_deleted` any more and cannot be restored. The tombstone
-- stays (a device that has not synced yet must still find the doc deleted). The space goes back to the owner.
create function public.purge_deleted(p_scope uuid, p_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me     text := auth.user_id();
  v_owner  text;
  v_before bigint;
  v_after  bigint;
begin
  perform sync.require_member(p_scope, v_me);
  -- the scope's lock, then the owner's counters, as `push` takes them
  select owner_id into v_owner from sync.scopes where id = p_scope for update;
  if v_owner is distinct from v_me then
    raise exception 'only the owner can empty the trash of a share' using errcode = 'PT403';
  end if;
  perform 1 from sync.profiles where user_id = v_owner for update;
  perform 1 from sync.docs where scope_id = p_scope and id = p_id and deleted;
  if not found then
    raise exception 'no such deleted item' using errcode = 'PT404';
  end if;
  v_before := sync.doc_bytes(p_scope, p_id);
  delete from sync.doc_revs where scope_id = p_scope and id = p_id;
  v_after := sync.doc_bytes(p_scope, p_id);
  update sync.profiles set used_bytes = greatest(used_bytes + v_after - v_before, 0) where user_id = v_owner;
end $$;

-- ── D6: the activity feed ────────────────────────────────────────────────────────────────────────────────────────────────────

create index docs_by_time on sync.docs (scope_id, updated_at desc);
create index doc_revs_by_time on sync.doc_revs (scope_id, updated_at desc);

-- The newest changes of a share's notes and lists, newest first: [{ id, kind, event, title, by, at }]. `event` is created (revision 1),
-- edited, or deleted; `title` is the note's title when it had one (a deleted note's is from its last live revision). Each doc is in it
-- once for its current state and once for each earlier revision the server still keeps (the newest 30, 1 MB), so a note saved often
-- is in it often: the app folds the runs of one person together. At most `p_limit` (1 to 200).
create function public.activity(p_scope uuid, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  perform sync.require_member(p_scope, auth.user_id());
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'kind', e.kind, 'event', e.event,
             'title', e.title, 'by', split_part(coalesce(p.email, ''), '@', 1), 'at', e.at) order by e.at desc)
      from (select * from (
              (select d.id, d.kind, d.updated_by, d.updated_at as at,
                      case when d.deleted then 'deleted' when d.rev = 1 then 'created' else 'edited' end as event,
                      sync.title_of(case when d.deleted
                                         then (select v.payload from sync.doc_revs v
                                                where v.scope_id = d.scope_id and v.id = d.id and v.payload <> ''
                                                order by v.rev desc limit 1)
                                         else d.payload end) as title
                 from sync.docs d
                where d.scope_id = p_scope and d.kind in ('note', 'tasklist')
                order by d.updated_at desc limit v_limit)
              union all
              (select v.id, d.kind, v.updated_by, v.updated_at,
                      case when v.rev = 1 then 'created' else 'edited' end,
                      sync.title_of(v.payload)
                 from sync.doc_revs v join sync.docs d on d.scope_id = v.scope_id and d.id = v.id
                where v.scope_id = p_scope and v.payload <> '' and d.kind in ('note', 'tasklist')
                order by v.updated_at desc limit v_limit)
            ) u order by u.at desc limit v_limit) e
      left join sync.profiles p on p.user_id = e.updated_by
  ), '[]'::jsonb);
end $$;

revoke all on function public.list_deleted(uuid, integer) from public;
revoke all on function public.purge_deleted(uuid, text) from public;
revoke all on function public.activity(uuid, integer) from public;
grant execute on function public.list_deleted(uuid, integer) to authenticated;
grant execute on function public.purge_deleted(uuid, text) to authenticated;
grant execute on function public.activity(uuid, integer) to authenticated;
