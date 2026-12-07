-- server/migrations/009_invite_mail_limit.sql
-- Graphene sync, part 9: an invitation is mailed at most twice. In 008 `sent_invite` answered every time for 10 minutes, and each answer is
-- one mail to an address that someone else chose, so one invitation could be turned into many mails by calling the website's `api/invite`
-- again and again. It now counts the answers and says PT404 after the second: a retry after a send that failed is allowed, nothing more.
-- With the limits of 008 (20 invitations a day per owner, 3 a day per address) that is at most 6 mails a day to one address.

alter table sync.invites add column mail_count integer not null default 0;

-- As in 008, but it writes now (so it is no longer `stable`)
create or replace function public.sent_invite(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me text := auth.user_id();
  v_r  jsonb;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = 'PT401';
  end if;
  update sync.invites i set mail_count = i.mail_count + 1
    from sync.scopes s, sync.profiles p
    where i.id = p_id and i.invited_by = v_me and i.state = 'open' and i.created_at > now() - interval '10 minutes' and i.mail_count < 2
      and s.id = i.scope_id and p.user_id = i.invited_by
    returning jsonb_build_object('email', i.email, 'share', s.name, 'from', p.email) into v_r;
  if v_r is null then
    raise exception 'no such invitation' using errcode = 'PT404';
  end if;
  return v_r;
end $$;
