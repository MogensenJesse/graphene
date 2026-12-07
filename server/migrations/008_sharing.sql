-- server/migrations/008_sharing.sql
-- Graphene sync, part 8: sharing a folder or a task list with other people (plan 04, D1). The scope kind 'share' and the `members`
-- table have been there since 001; this adds the invitations and the calls that make, join, leave and stop a share.
--
-- Rules (the owner confirmed on 2026-12-02 that only the owner invites, removes and stops sharing):
-- * Only the owner invites, cancels an invitation, removes a member and stops sharing. An invitation is for an address, and only the account
--   with that address (read from the sign-in token, which a code proved) can see it, accept it or decline it.
-- * Both pay: the owner's plan keeps the share alive (as it does for a vault) and a member's own plan is needed to accept and to sync
--   (`require_member` checks both). Leaving, declining, cancelling, removing and stopping need no plan, so nobody is stuck in a share.
-- * Someone who was removed, who left, or whose share was stopped gets PT410 from the next call, not PT403 ("no such vault"), so the app
--   can turn the folder into a plain local copy. Their ids are kept 30 days in `sync.gone_members`; after that the call says PT403, which
--   the app takes the same way.
-- * An invitation makes a mail go to an address that someone else chose, so there are limits: at most 20 invitations a day per owner and 3
--   a day per address (PT429), and only a paid owner can invite. An open invitation lives 30 days. `sent_invite` hands the mail function
--   the address and the share's name for the inviter only, and only in the first 10 minutes.
-- * The owner pays for the storage of a share (the docs count on the owner's profile, as in `push`); a member's profile is not charged.

-- ── Tables ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

create table sync.invites (
  id         uuid primary key default gen_random_uuid(),
  scope_id   uuid not null references sync.scopes (id) on delete cascade,
  -- trimmed, lower case
  email      text not null check (email = lower(email) and length(email) between 3 and 254),
  invited_by text not null references sync.profiles (user_id),
  -- a decided invitation stays a day or more so that the limits below still count it
  state      text not null default 'open' check (state in ('open', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now()
);
create unique index invites_one_open on sync.invites (scope_id, email) where state = 'open';
create index invites_by_email on sync.invites (email, created_at);
create index invites_by_owner on sync.invites (invited_by, created_at);
alter table sync.invites enable row level security; -- no policies, as the other tables: only the functions reach it

create table sync.gone_members (
  scope_id uuid not null,
  user_id  text not null,
  gone_at  timestamptz not null default now(),
  primary key (scope_id, user_id)
);
alter table sync.gone_members enable row level security;

-- ── The check every call makes ───────────────────────────────────────────────────────────────────────────────────────────────

-- As in 001, and now also: someone who was in the share and is not any more gets PT410, and the caller's own plan must be paid too.
-- For a vault the caller is the owner, so nothing changes there.
create or replace function sync.require_member(p_scope uuid, p_user text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tier text;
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
  select o.tier into v_tier
    from sync.scopes s join sync.profiles o on o.user_id = s.owner_id
    where s.id = p_scope;
  if v_tier is distinct from 'paid' then
    raise exception 'sync is a paid feature' using errcode = 'PT402';
  end if;
  select tier into v_tier from sync.profiles where user_id = p_user;
  if v_tier is distinct from 'paid' then
    raise exception 'sync is a paid feature' using errcode = 'PT402';
  end if;
end $$;

-- ── Making a share and inviting ──────────────────────────────────────────────────────────────────────────────────────────────

-- A new share of the caller's, who must be on the paid tier. At most 20 (the profile row is locked while they are counted). Gives its id.
create function public.create_share(p_name text) returns uuid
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
  if (select count(*) from sync.scopes where owner_id = v_me and kind = 'share') >= 20 then
    raise exception 'at most 20 shares' using errcode = 'PT400';
  end if;
  insert into sync.scopes (owner_id, kind, name) values (v_me, 'share', p_name) returning id into v_id;
  insert into sync.members (scope_id, user_id, role) values (v_id, v_me, 'owner');
  return v_id;
end $$;

-- Invites an address to a share. Gives the invitation's id (the same id again for an address that already has an open one, so a retry
-- after a lost answer is harmless). The mail is not sent here: the app calls the website's function with this id (`sent_invite`).
create function public.invite(p_scope uuid, p_email text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := auth.user_id();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_kind  text;
  v_tier  text;
  v_id    uuid;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  perform 1 from sync.members where scope_id = p_scope and user_id = v_me and role = 'owner';
  if not found then
    raise exception 'no such share' using errcode = 'PT403';
  end if;
  -- the locks of a push (the share, then the owner's profile), which also make two invitations at once take turns, so the limits hold
  select kind into v_kind from sync.scopes where id = p_scope for update;
  if not found then
    raise exception 'no such share' using errcode = 'PT403';
  end if;
  select tier into v_tier from sync.profiles where user_id = v_me for update;
  if v_tier is distinct from 'paid' then
    raise exception 'sync is a paid feature' using errcode = 'PT402';
  end if;
  if v_kind <> 'share' then
    raise exception 'only a share can have members' using errcode = 'PT400';
  end if;
  if length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'that is not an email address' using errcode = 'PT400';
  end if;
  if v_email = lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'that is your own address' using errcode = 'PT400';
  end if;
  if exists (select 1 from sync.members m join sync.profiles p on p.user_id = m.user_id
              where m.scope_id = p_scope and lower(p.email) = v_email) then
    raise exception 'already in this share' using errcode = 'PT409';
  end if;
  delete from sync.invites where created_at < now() - interval '30 days';
  delete from sync.gone_members where gone_at < now() - interval '30 days';
  select id into v_id from sync.invites where scope_id = p_scope and email = v_email and state = 'open';
  if found then
    return v_id;
  end if;
  if (select count(*) from sync.invites where invited_by = v_me and created_at > now() - interval '1 day') >= 20
     or (select count(*) from sync.invites where email = v_email and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many invitations' using errcode = 'PT429';
  end if;
  insert into sync.invites (scope_id, email, invited_by) values (p_scope, v_email, v_me) returning id into v_id;
  return v_id;
end $$;

-- What the website's mail function needs for one invitation: the address, the share's name and who invited. Only for the one who made
-- it, only while it is open and under 10 minutes old, so the mail function cannot be used to mail an old or someone else's invitation.
create function public.sent_invite(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me text := auth.user_id();
  v_r  jsonb;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  select jsonb_build_object('email', i.email, 'share', s.name, 'from', p.email) into v_r
    from sync.invites i
    join sync.scopes s on s.id = i.scope_id
    join sync.profiles p on p.user_id = i.invited_by
    where i.id = p_id and i.invited_by = v_me and i.state = 'open' and i.created_at > now() - interval '10 minutes';
  if v_r is null then
    raise exception 'no such invitation' using errcode = 'PT404';
  end if;
  return v_r;
end $$;

-- Takes an open invitation back (a wrong address): the owner only. A cancelled one still counts for the limits.
create function public.cancel_invite(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := auth.user_id();
  v_scope uuid;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  select i.scope_id into v_scope
    from sync.invites i join sync.members m on m.scope_id = i.scope_id and m.user_id = v_me and m.role = 'owner'
    where i.id = p_id;
  if not found then
    raise exception 'no such invitation' using errcode = 'PT404';
  end if;
  perform 1 from sync.scopes where id = v_scope for update; -- an accept that is running finishes first
  update sync.invites set state = 'cancelled' where id = p_id and state = 'open';
  if not found then
    raise exception 'no such invitation' using errcode = 'PT404';
  end if;
end $$;

-- ── The invited person ───────────────────────────────────────────────────────────────────────────────────────────────────────

-- The open invitations for the caller's address: [{ id, share, from, created_at }], oldest first. `from` is the part of the inviter's
-- address before the @. Works on a free account too (it only lists), so the app can say what is waiting.
create function public.list_invites() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me    text := auth.user_id();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
                   'id', i.id, 'share', s.name, 'from', split_part(p.email, '@', 1), 'created_at', i.created_at)
                 order by i.created_at), '[]'::jsonb)
            from sync.invites i
            join sync.scopes s on s.id = i.scope_id
            join sync.profiles p on p.user_id = i.invited_by
            where i.email = v_email and i.state = 'open' and i.created_at > now() - interval '30 days');
end $$;

-- Joins the share an invitation is for, as an editor. Gives the share's id. Both plans must be paid. Anyone but the address the
-- invitation names (and an invitation that is not there any more) gets PT404, so an id tells nothing.
create function public.accept_invite(p_id uuid) returns uuid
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
    raise exception 'sync is a paid feature' using errcode = 'PT402';
  end if;
  insert into sync.members (scope_id, user_id, role) values (v_scope, v_me, 'editor') on conflict do nothing;
  delete from sync.gone_members where scope_id = v_scope and user_id = v_me;
  update sync.invites set state = 'accepted' where id = p_id;
  return v_scope;
end $$;

create function public.decline_invite(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me    text := auth.user_id();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  update sync.invites set state = 'declined'
    where id = p_id and email = v_email and state = 'open' and created_at > now() - interval '30 days';
  if not found then
    raise exception 'no such invitation' using errcode = 'PT404';
  end if;
end $$;

-- ── Members ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

-- { members: [{ user_id, name, email, role, you }], invites: [{ id, email, created_at }] }, the owner first. `name` is the part of the
-- address before the @; the full address (`email`) and the open invitations are the owner's to see, for everyone else they are null / empty.
create function public.list_members(p_scope uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me    text := auth.user_id();
  v_owner boolean;
begin
  perform sync.require_member(p_scope, v_me);
  v_owner := exists (select 1 from sync.members where scope_id = p_scope and user_id = v_me and role = 'owner');
  return jsonb_build_object(
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
                         'user_id', m.user_id, 'name', split_part(p.email, '@', 1),
                         'email', case when v_owner then p.email end, 'role', m.role, 'you', m.user_id = v_me)
                       order by (m.role = 'owner') desc, p.email), '[]'::jsonb)
                  from sync.members m join sync.profiles p on p.user_id = m.user_id
                  where m.scope_id = p_scope),
    'invites', case when v_owner then
                 (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'created_at', i.created_at)
                                  order by i.created_at), '[]'::jsonb)
                    from sync.invites i
                    where i.scope_id = p_scope and i.state = 'open' and i.created_at > now() - interval '30 days')
               else '[]'::jsonb end);
end $$;

-- The owner takes someone out of the share. Their next call says PT410.
create function public.remove_member(p_scope uuid, p_user text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me text := auth.user_id();
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  perform 1 from sync.members where scope_id = p_scope and user_id = v_me and role = 'owner';
  if not found then
    raise exception 'no such share' using errcode = 'PT403';
  end if;
  if p_user = v_me then
    raise exception 'the owner stops sharing instead' using errcode = 'PT400';
  end if;
  perform 1 from sync.scopes where id = p_scope for update; -- a push that is running finishes first
  delete from sync.members where scope_id = p_scope and user_id = p_user and role <> 'owner';
  if not found then
    raise exception 'not in this share' using errcode = 'PT404';
  end if;
  insert into sync.gone_members (scope_id, user_id) values (p_scope, p_user)
    on conflict (scope_id, user_id) do update set gone_at = now();
end $$;

-- A member who is not the owner leaves. Their other devices get PT410 at the next call.
create function public.leave_share(p_scope uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := auth.user_id();
  v_role text;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  select role into v_role from sync.members where scope_id = p_scope and user_id = v_me;
  if not found then
    if exists (select 1 from sync.gone_members where scope_id = p_scope and user_id = v_me) then
      raise exception 'you are not in this share any more' using errcode = 'PT410';
    end if;
    raise exception 'no such share' using errcode = 'PT403';
  end if;
  if v_role = 'owner' then
    raise exception 'the owner stops sharing instead' using errcode = 'PT409';
  end if;
  perform 1 from sync.scopes where id = p_scope for update;
  delete from sync.members where scope_id = p_scope and user_id = v_me;
  insert into sync.gone_members (scope_id, user_id) values (p_scope, v_me)
    on conflict (scope_id, user_id) do update set gone_at = now();
end $$;

-- The owner ends the share: its docs, kept revisions, images and invitations are deleted, and every member, the owner's other devices
-- included, gets PT410 at the next call. Everyone keeps what is on their own device. It takes the locks of a push and `delete_vault`
-- (the share, then the owner's profile) and gives the storage back.
create function public.stop_sharing(p_scope uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := auth.user_id();
  v_kind text;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  perform 1 from sync.members where scope_id = p_scope and user_id = v_me and role = 'owner';
  if not found then
    raise exception 'no such share' using errcode = 'PT403';
  end if;
  select kind into v_kind from sync.scopes where id = p_scope for update;
  if not found then
    raise exception 'no such share' using errcode = 'PT403';
  end if;
  if v_kind <> 'share' then
    raise exception 'a vault is deleted, not stopped' using errcode = 'PT400';
  end if;
  perform 1 from sync.profiles where user_id = v_me for update;
  insert into sync.gone_members (scope_id, user_id)
    select scope_id, user_id from sync.members where scope_id = p_scope
    on conflict (scope_id, user_id) do update set gone_at = now();
  delete from sync.scopes where id = p_scope; -- members, docs, revisions, images and invitations go with it (on delete cascade)
  update sync.profiles set used_bytes = sync.recount(v_me) where user_id = v_me;
end $$;

-- ── Who may call them ────────────────────────────────────────────────────────────────────────────────────────────────────────

revoke all on function public.create_share(text) from public;
revoke all on function public.invite(uuid, text) from public;
revoke all on function public.sent_invite(uuid) from public;
revoke all on function public.cancel_invite(uuid) from public;
revoke all on function public.list_invites() from public;
revoke all on function public.accept_invite(uuid) from public;
revoke all on function public.decline_invite(uuid) from public;
revoke all on function public.list_members(uuid) from public;
revoke all on function public.remove_member(uuid, text) from public;
revoke all on function public.leave_share(uuid) from public;
revoke all on function public.stop_sharing(uuid) from public;
grant execute on function public.create_share(text) to authenticated;
grant execute on function public.invite(uuid, text) to authenticated;
grant execute on function public.sent_invite(uuid) to authenticated;
grant execute on function public.cancel_invite(uuid) to authenticated;
grant execute on function public.list_invites() to authenticated;
grant execute on function public.accept_invite(uuid) to authenticated;
grant execute on function public.decline_invite(uuid) to authenticated;
grant execute on function public.list_members(uuid) to authenticated;
grant execute on function public.remove_member(uuid, text) to authenticated;
grant execute on function public.leave_share(uuid) to authenticated;
grant execute on function public.stop_sharing(uuid) to authenticated;
