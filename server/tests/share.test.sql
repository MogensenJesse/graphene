-- server/tests/share.test.sql
-- Tests of sharing (migrations 008 and 009: invitations, members, leaving, stopping, the limit on invitation mails; from 010 only the
-- PT411 assertion that it changed, the rest of 010 is share_trash.test.sql). Run it, like
-- sync.test.sql, on a Neon BRANCH of the project that has migrations 001 to 010, never on main by hand:
--
--   psql "$BRANCH_CONNECTION_STRING" -v ON_ERROR_STOP=1 -f server/tests/share.test.sql
--
-- It makes users called `test-...` (whose address is `<id>@test.invalid`), signs in as them by setting the `request.jwt.claims` the Data
-- API sets, and removes them again at the end. It stops with an error that starts with FAILED at the first thing that is wrong, and ends
-- with `all share tests passed`.

create function pg_temp.as_user(p_user text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p_user is null then '{}'
         else jsonb_build_object('sub', p_user, 'email', p_user || '@test.invalid')::text end, true);
  -- on a direct connection (the Neon tools) the security-definer functions only see the claims once this was called outside them
  if p_user is not null then perform auth.user_id(); end if;
end $$;

create function pg_temp.assert_ok(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'FAILED: %', p_what;
  end if;
end $$;

-- Runs the statement and needs it to fail with exactly this SQLSTATE
create function pg_temp.expect_error(p_state text, p_sql text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state then
      return;
    end if;
    raise exception 'FAILED: expected % but got % (%) from: %', p_state, sqlstate, sqlerrm, left(p_sql, 120);
  end;
  raise exception 'FAILED: expected % but it worked: %', p_state, left(p_sql, 120);
end $$;

-- Whether the caller's list_scopes has this scope, and with which role
create function pg_temp.my_role(p_scope uuid) returns text language sql as $$
  select e ->> 'role' from jsonb_array_elements(public.list_scopes()) e where e ->> 'id' = p_scope::text
$$;

do $$
declare
  v_share uuid;
  v_vault uuid;
  v_inv   uuid;
  v_inv2  uuid;
  v_s2    uuid;
  v_s3    uuid;
  v_s4    uuid;
  r       jsonb;
  i       integer;
  v_fn    text;
  v_ann_used bigint;
begin
  delete from sync.invites where invited_by like 'test-%' or email like '%@test.invalid';
  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.gone_members where user_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';
  delete from sync.deleted_users where user_id like 'test-%';

  -- ann owns, ben and cy are paid, dee is free, eve is a paid stranger
  perform pg_temp.as_user('test-dee');
  perform public.ensure_profile();
  for v_fn in select unnest(array['test-ann', 'test-ben', 'test-cy', 'test-eve', 'test-spam']) loop
    perform pg_temp.as_user(v_fn);
    perform public.ensure_profile();
  end loop;
  update sync.profiles set tier = 'paid' where user_id in ('test-ann', 'test-ben', 'test-cy', 'test-eve', 'test-spam');

  -- ── Making a share ──────────────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user(null);
  perform pg_temp.expect_error('PT401', 'select public.create_share(''x'')');
  perform pg_temp.expect_error('PT401', 'select public.list_invites()');
  perform pg_temp.as_user('test-dee');
  perform pg_temp.expect_error('PT402', 'select public.create_share(''x'')');

  perform pg_temp.as_user('test-ann');
  v_share := public.create_share('Plans');
  perform pg_temp.assert_ok(pg_temp.my_role(v_share) = 'owner'
                        and (select kind from sync.scopes where id = v_share) = 'share', 'a new share is a scope of kind share, and the maker is its owner');
  v_vault := public.create_vault('Personal');

  -- ── Inviting ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT403', format('select public.invite(%L, %L)', v_share, 'test-cy@test.invalid'));
  perform pg_temp.as_user('test-eve');
  perform pg_temp.expect_error('PT403', format('select public.invite(%L, %L)', v_share, 'test-cy@test.invalid'));

  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT400', format('select public.invite(%L, %L)', v_share, 'not an address'));
  perform pg_temp.expect_error('PT400', format('select public.invite(%L, %L)', v_share, 'a@b'));
  perform pg_temp.expect_error('PT400', format('select public.invite(%L, %L)', v_share, null));
  perform pg_temp.expect_error('PT400', format('select public.invite(%L, %L)', v_share, 'test-ann@test.invalid'));
  perform pg_temp.expect_error('PT400', format('select public.invite(%L, %L)', v_vault, 'test-ben@test.invalid'));
  v_inv := public.invite(v_share, '  Test-Ben@Test.Invalid ');
  perform pg_temp.assert_ok((select email from sync.invites where id = v_inv) = 'test-ben@test.invalid'
                        and (select state from sync.invites where id = v_inv) = 'open', 'an invitation is for the trimmed, lower-case address');
  perform pg_temp.assert_ok(public.invite(v_share, 'test-ben@test.invalid') = v_inv
                        and (select count(*) from sync.invites where scope_id = v_share) = 1, 'a second invitation to the same address is the same one');
  update sync.profiles set tier = 'free' where user_id = 'test-ann';
  perform pg_temp.expect_error('PT402', format('select public.invite(%L, %L)', v_share, 'test-cy@test.invalid'));
  update sync.profiles set tier = 'paid' where user_id = 'test-ann';

  -- ── What the mail function may ask ──────────────────────────────────────────────────────────────────────────────────────
  r := public.sent_invite(v_inv);
  perform pg_temp.assert_ok(r ->> 'email' = 'test-ben@test.invalid' and r ->> 'share' = 'Plans' and r ->> 'from' = 'test-ann@test.invalid',
                        'the inviter gets the address, the share and the sender for the mail');
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT404', format('select public.sent_invite(%L)', v_inv)); -- the invited person is not the one who sends
  perform pg_temp.as_user('test-eve');
  perform pg_temp.expect_error('PT404', format('select public.sent_invite(%L)', v_inv));
  perform pg_temp.as_user('test-ann');
  update sync.invites set created_at = now() - interval '11 minutes' where id = v_inv;
  perform pg_temp.expect_error('PT404', format('select public.sent_invite(%L)', v_inv));
  update sync.invites set created_at = now() where id = v_inv;
  perform pg_temp.expect_error('PT404', format('select public.sent_invite(%L)', gen_random_uuid()));

  -- ── An invitation is mailed at most twice (migration 009) ───────────────────────────────────────────────────────────────
  perform pg_temp.assert_ok((select mail_count from sync.invites where id = v_inv) = 1, 'the asks that were refused above were not counted');
  r := public.sent_invite(v_inv);
  perform pg_temp.assert_ok(r ->> 'email' = 'test-ben@test.invalid', 'a second answer is allowed, for a mail that did not go out');
  perform pg_temp.expect_error('PT404', format('select public.sent_invite(%L)', v_inv)); -- a third is not
  perform pg_temp.assert_ok((select mail_count from sync.invites where id = v_inv) = 2, 'the refused third ask was not counted');

  -- ── Seeing, declining and accepting ─────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-ben');
  r := public.list_invites();
  perform pg_temp.assert_ok(jsonb_array_length(r) = 1 and r -> 0 ->> 'id' = v_inv::text and r -> 0 ->> 'share' = 'Plans'
                        and r -> 0 ->> 'from' = 'test-ann', 'the invited person sees the invitation, with the share and the sender''s name');
  perform pg_temp.as_user('test-eve');
  perform pg_temp.assert_ok(public.list_invites() = '[]'::jsonb, 'someone else sees nothing');
  perform pg_temp.expect_error('PT404', format('select public.accept_invite(%L)', v_inv));
  perform pg_temp.expect_error('PT404', format('select public.decline_invite(%L)', v_inv));
  perform pg_temp.expect_error('PT404', format('select public.cancel_invite(%L)', v_inv));
  perform pg_temp.assert_ok((select state from sync.invites where id = v_inv) = 'open', 'a stranger changed nothing');

  perform pg_temp.as_user('test-ann');
  v_inv2 := public.invite(v_share, 'test-dee@test.invalid');
  perform pg_temp.as_user('test-dee');
  perform pg_temp.assert_ok(jsonb_array_length(public.list_invites()) = 1, 'a free account sees its invitations');
  perform pg_temp.expect_error('PT402', format('select public.accept_invite(%L)', v_inv2)); -- both pay
  perform pg_temp.assert_ok((select state from sync.invites where id = v_inv2) = 'open', 'a refused accept leaves the invitation open');
  perform public.decline_invite(v_inv2);
  perform pg_temp.assert_ok(public.list_invites() = '[]'::jsonb, 'a declined invitation is gone from the list');
  perform pg_temp.expect_error('PT404', format('select public.accept_invite(%L)', v_inv2));
  perform pg_temp.expect_error('PT404', format('select public.decline_invite(%L)', v_inv2));

  perform pg_temp.as_user('test-ben');
  perform pg_temp.assert_ok(public.accept_invite(v_inv) = v_share, 'accepting gives the share''s id');
  perform pg_temp.assert_ok(pg_temp.my_role(v_share) = 'editor', 'the new member is an editor');
  perform pg_temp.expect_error('PT404', format('select public.accept_invite(%L)', v_inv));
  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT409', format('select public.invite(%L, %L)', v_share, 'test-ben@test.invalid'));

  -- ── Working in a share, and who pays ────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-ben');
  r := public.push(v_share, '[{"id":"a","kind":"note","base_rev":0,"payload":"from ben","deleted":false}]');
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'accepted') = 1, 'a member can push to the share');
  perform pg_temp.as_user('test-ann');
  r := public.pull(v_share, 0, 200);
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'docs') = 1 and r -> 'docs' -> 0 ->> 'updated_by' = 'test-ben', 'the owner pulls what the member pushed');
  perform pg_temp.assert_ok((select used_bytes from sync.profiles where user_id = 'test-ann') > 0
                        and (select used_bytes from sync.profiles where user_id = 'test-ben') = 0, 'the owner pays for the storage, not the member');
  update sync.profiles set tier = 'free' where user_id = 'test-ben';
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT402', format('select public.pull(%L)', v_share)); -- a member's own plan
  perform pg_temp.expect_error('PT402', format('select public.push(%L, %L::jsonb)', v_share, '[]'));
  update sync.profiles set tier = 'paid' where user_id = 'test-ben';
  update sync.profiles set tier = 'free' where user_id = 'test-ann';
  perform pg_temp.expect_error('PT411', format('select public.pull(%L)', v_share)); -- the owner's plan keeps the share alive (PT411 since 010; for the owner it is PT402)
  update sync.profiles set tier = 'paid' where user_id = 'test-ann';
  perform public.pull(v_share);

  -- ── Members ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-ann');
  v_inv := public.invite(v_share, 'test-cy@test.invalid');
  r := public.list_members(v_share);
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'members') = 2 and r -> 'members' -> 0 ->> 'role' = 'owner'
                        and r -> 'members' -> 0 ->> 'email' = 'test-ann@test.invalid' and r -> 'members' -> 1 ->> 'email' = 'test-ben@test.invalid'
                        and (r -> 'members' -> 0 ->> 'you')::boolean and not (r -> 'members' -> 1 ->> 'you')::boolean
                        and jsonb_array_length(r -> 'invites') = 1 and r -> 'invites' -> 0 ->> 'email' = 'test-cy@test.invalid',
                        'the owner sees every member with the address, and the open invitations');
  perform pg_temp.as_user('test-ben');
  r := public.list_members(v_share);
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'members') = 2 and r -> 'members' -> 0 ->> 'name' = 'test-ann'
                        and r -> 'members' -> 0 -> 'email' = 'null'::jsonb and r -> 'members' -> 1 -> 'email' = 'null'::jsonb
                        and r -> 'invites' = '[]'::jsonb, 'an editor sees the names, not the addresses, and no invitations');
  perform pg_temp.as_user('test-eve');
  perform pg_temp.expect_error('PT403', format('select public.list_members(%L)', v_share));

  -- cancelling an invitation
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT404', format('select public.cancel_invite(%L)', v_inv)); -- only the owner
  perform pg_temp.as_user('test-ann');
  perform public.cancel_invite(v_inv);
  perform pg_temp.expect_error('PT404', format('select public.cancel_invite(%L)', v_inv));
  perform pg_temp.as_user('test-cy');
  perform pg_temp.assert_ok(public.list_invites() = '[]'::jsonb, 'a cancelled invitation is not listed');
  perform pg_temp.expect_error('PT404', format('select public.accept_invite(%L)', v_inv));
  perform pg_temp.as_user('test-ann');
  v_inv := public.invite(v_share, 'test-cy@test.invalid'); -- a new one after a cancel
  perform pg_temp.as_user('test-cy');
  perform public.accept_invite(v_inv);

  -- removing
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT403', format('select public.remove_member(%L, %L)', v_share, 'test-cy'));
  perform pg_temp.as_user('test-eve');
  perform pg_temp.expect_error('PT403', format('select public.remove_member(%L, %L)', v_share, 'test-cy'));
  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT400', format('select public.remove_member(%L, %L)', v_share, 'test-ann'));
  perform pg_temp.expect_error('PT404', format('select public.remove_member(%L, %L)', v_share, 'test-nobody'));
  perform public.remove_member(v_share, 'test-cy');
  perform pg_temp.as_user('test-cy');
  perform pg_temp.expect_error('PT410', format('select public.pull(%L)', v_share));
  perform pg_temp.expect_error('PT410', format('select public.push(%L, %L::jsonb)', v_share, '[]'));
  perform pg_temp.expect_error('PT410', format('select public.head(%L)', v_share));
  perform pg_temp.expect_error('PT410', format('select public.leave_share(%L)', v_share));
  perform pg_temp.assert_ok(pg_temp.my_role(v_share) is null, 'a removed member does not list the share');
  perform pg_temp.as_user('test-eve');
  perform pg_temp.expect_error('PT403', format('select public.pull(%L)', v_share)); -- never in it: not PT410
  perform pg_temp.as_user('test-ann');
  v_inv := public.invite(v_share, 'test-cy@test.invalid'); -- she can ask again
  perform pg_temp.as_user('test-cy');
  perform public.accept_invite(v_inv);
  perform public.pull(v_share);
  perform pg_temp.assert_ok(not exists (select 1 from sync.gone_members where scope_id = v_share and user_id = 'test-cy'), 'joining again clears the PT410 mark');

  -- leaving
  perform public.leave_share(v_share);
  perform pg_temp.expect_error('PT410', format('select public.pull(%L)', v_share));
  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT409', format('select public.leave_share(%L)', v_share));
  perform pg_temp.as_user('test-eve');
  perform pg_temp.expect_error('PT403', format('select public.leave_share(%L)', v_share));
  perform pg_temp.assert_ok((select count(*) from sync.members where scope_id = v_share) = 2, 'the owner and ben are still in');

  -- a day later the invitations so far no longer count for the limits
  update sync.invites set created_at = now() - interval '2 days' where invited_by = 'test-ann';

  -- an old mark is forgotten, and then the call says PT403, which the app takes the same way
  update sync.gone_members set gone_at = now() - interval '31 days' where scope_id = v_share and user_id = 'test-cy';
  perform pg_temp.as_user('test-ann');
  perform public.invite(v_share, 'test-cy@test.invalid');
  perform pg_temp.assert_ok(not exists (select 1 from sync.gone_members where scope_id = v_share and user_id = 'test-cy'), 'marks older than 30 days are cleaned');

  -- ── Limits and expiry ───────────────────────────────────────────────────────────────────────────────────────────────────
  update sync.invites set created_at = now() - interval '31 days' where scope_id = v_share and email = 'test-cy@test.invalid';
  perform pg_temp.as_user('test-cy');
  perform pg_temp.assert_ok(public.list_invites() = '[]'::jsonb, 'an invitation over 30 days old is not listed');
  perform pg_temp.as_user('test-ann');
  v_inv2 := public.invite(v_share, 'test-cy@test.invalid');
  perform pg_temp.assert_ok(v_inv2 is not null and (select count(*) from sync.invites where scope_id = v_share and email = 'test-cy@test.invalid') = 1,
                        'an expired invitation is replaced by a new one');
  perform pg_temp.expect_error('PT404', format('select public.accept_invite(%L)', v_inv)); -- the earlier, accepted one

  -- three a day to one address, from any owner
  perform public.invite(v_share, 'test-lim@test.invalid');
  v_s2 := public.create_share('Second');
  perform public.invite(v_s2, 'test-lim@test.invalid');
  perform pg_temp.as_user('test-spam');
  v_s3 := public.create_share('Spam');
  perform public.invite(v_s3, 'test-lim@test.invalid');
  perform pg_temp.as_user('test-ann');
  v_inv := public.invite(v_share, 'test-lim@test.invalid');
  perform pg_temp.assert_ok(v_inv is not null and (select count(*) from sync.invites where email = 'test-lim@test.invalid') = 3,
                        'an address that already has an open invitation gets the same one, not a limit error');
  v_s4 := public.create_share('Third');
  perform pg_temp.expect_error('PT429', format('select public.invite(%L, %L)', v_s4, 'test-lim@test.invalid'));

  -- twenty a day per owner, and a cancelled one still counts
  delete from sync.invites where invited_by = 'test-spam';
  perform pg_temp.as_user('test-spam');
  for i in 1..20 loop
    v_inv := public.invite(v_s3, format('test-m%s@test.invalid', i));
  end loop;
  perform pg_temp.expect_error('PT429', format('select public.invite(%L, %L)', v_s3, 'test-m21@test.invalid'));
  perform public.cancel_invite(v_inv);
  perform pg_temp.expect_error('PT429', format('select public.invite(%L, %L)', v_s3, 'test-m21@test.invalid'));
  update sync.invites set created_at = now() - interval '25 hours' where invited_by = 'test-spam';
  perform public.invite(v_s3, 'test-m21@test.invalid');

  -- at most 20 shares
  delete from sync.scopes where owner_id = 'test-spam';
  perform pg_temp.as_user('test-spam');
  for i in 1..20 loop
    perform public.create_share('s' || i);
  end loop;
  perform pg_temp.expect_error('PT400', 'select public.create_share(''one too many'')');
  delete from sync.scopes where owner_id = 'test-spam';

  -- ── Stopping ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT403', format('select public.stop_sharing(%L)', v_share));
  perform pg_temp.as_user('test-eve');
  perform pg_temp.expect_error('PT403', format('select public.stop_sharing(%L)', v_share));
  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT400', format('select public.stop_sharing(%L)', v_vault)); -- a vault is deleted, not stopped
  perform public.push(v_share, '[{"id":"b","kind":"note","base_rev":0,"payload":"mine","deleted":false}]');
  v_ann_used := (select used_bytes from sync.profiles where user_id = 'test-ann');
  perform public.stop_sharing(v_share);
  perform pg_temp.assert_ok(not exists (select 1 from sync.scopes where id = v_share)
                        and not exists (select 1 from sync.docs where scope_id = v_share)
                        and not exists (select 1 from sync.invites where scope_id = v_share), 'stopping deletes the share, its docs and its invitations');
  perform pg_temp.assert_ok((select used_bytes from sync.profiles where user_id = 'test-ann') = sync.recount('test-ann')
                        and (select used_bytes from sync.profiles where user_id = 'test-ann') < v_ann_used, 'the owner gets the storage back');
  perform pg_temp.expect_error('PT410', format('select public.pull(%L)', v_share)); -- the owner's other device
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT410', format('select public.pull(%L)', v_share));
  perform pg_temp.expect_error('PT410', format('select public.push(%L, %L::jsonb)', v_share, '[]'));
  perform pg_temp.assert_ok(pg_temp.my_role(v_share) is null, 'after the stop the share is not listed');
  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT403', format('select public.stop_sharing(%L)', v_share)); -- already stopped

  -- ── Leaving the service ─────────────────────────────────────────────────────────────────────────────────────────────────
  v_s2 := public.create_share('Again');
  v_inv := public.invite(v_s2, 'test-ben@test.invalid');
  perform pg_temp.as_user('test-ben');
  perform public.accept_invite(v_inv);
  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT409', 'select public.delete_account()'); -- someone else is in her share
  perform pg_temp.assert_ok(exists (select 1 from sync.profiles where user_id = 'test-ann'), 'a refused delete changed nothing');
  perform pg_temp.as_user('test-ben');
  perform public.delete_account(); -- a member can always go; the share stays for the others
  perform pg_temp.assert_ok(exists (select 1 from sync.scopes where id = v_s2) and (select count(*) from sync.members where scope_id = v_s2) = 1,
                        'a member who deletes the account leaves the share to the owner');
  perform pg_temp.as_user('test-ann');
  perform public.delete_account(); -- nobody else is in it now

  -- ── Who may call them, and who may read the tables ──────────────────────────────────────────────────────────────────────
  for v_fn in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname in ('create_share', 'invite', 'sent_invite', 'cancel_invite', 'list_invites', 'accept_invite',
                                                            'decline_invite', 'list_members', 'remove_member', 'leave_share', 'stop_sharing') loop
    perform pg_temp.assert_ok(has_function_privilege('authenticated', v_fn, 'execute'), v_fn || ' can be called by a signed-in user');
    perform pg_temp.assert_ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = v_fn::regprocedure and a.grantee = 0),
                          v_fn || ' is not open to PUBLIC');
    perform pg_temp.assert_ok(not exists (select 1 from pg_roles where rolname = 'anonymous') or not has_function_privilege('anonymous', v_fn, 'execute'),
                          v_fn || ' cannot be called without signing in');
  end loop;
  perform pg_temp.assert_ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                              where n.nspname = 'public' and p.proname in ('create_share', 'invite', 'sent_invite', 'cancel_invite', 'list_invites',
                                'accept_invite', 'decline_invite', 'list_members', 'remove_member', 'leave_share', 'stop_sharing')) = 11, 'all eleven functions exist');
  for v_fn in select unnest(array['sync.invites', 'sync.gone_members']) loop
    perform pg_temp.assert_ok(not has_table_privilege('authenticated', v_fn, 'select, insert, update, delete'), v_fn || ' is closed to signed-in users');
  end loop;

  delete from sync.invites where invited_by like 'test-%' or email like '%@test.invalid';
  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.gone_members where user_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';
  delete from sync.deleted_users where user_id like 'test-%';
  raise notice 'all share tests passed';
end $$;
