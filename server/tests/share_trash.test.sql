-- server/tests/share_trash.test.sql
-- Tests of migration 010 (plan 04 D5, D6, D7): the shared trash, the activity feed, and PT411 when the owner's plan ends. Run it, like
-- the other two, on a Neon BRANCH of the project that has migrations 001 to 010, never on main by hand:
--
--   psql "$BRANCH_CONNECTION_STRING" -v ON_ERROR_STOP=1 -f server/tests/share_trash.test.sql
--
-- (Through the Neon tools: the three helper functions and the DO block as separate statements of one transaction.) It makes users called
-- `test-...`, signs in as them with the `request.jwt.claims` the Data API sets, and removes them again at the end. It stops with an error
-- that starts with FAILED at the first thing that is wrong, and ends with `all share trash tests passed`.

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

do $$
declare
  v_share uuid;
  v_inv   uuid;
  v_inv2  uuid;
  r       jsonb;
  x       jsonb;
  v_text  text;
  v_fn    text;
  v_used  bigint;
begin
  delete from sync.invites where invited_by like 'test-%' or email like '%@test.invalid';
  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.gone_members where user_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';
  delete from sync.deleted_users where user_id like 'test-%';

  for v_fn in select unnest(array['test-ann', 'test-ben', 'test-cy', 'test-eve']) loop
    perform pg_temp.as_user(v_fn);
    perform public.ensure_profile();
  end loop;
  update sync.profiles set tier = 'paid' where user_id like 'test-%';

  -- ann owns a share, ben is in it, eve is a stranger
  perform pg_temp.as_user('test-ann');
  v_share := public.create_share('Plans');
  v_inv := public.invite(v_share, 'test-ben@test.invalid');
  v_inv2 := public.invite(v_share, 'test-cy@test.invalid');
  perform pg_temp.as_user('test-ben');
  perform public.accept_invite(v_inv);

  -- ── D5: the shared trash ────────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-ann');
  perform public.push(v_share, jsonb_build_array(
    jsonb_build_object('id', 'n1', 'kind', 'note', 'base_rev', 0, 'deleted', false, 'payload', '{"title":"Plan A","body":"first"}'),
    jsonb_build_object('id', 'n2', 'kind', 'note', 'base_rev', 0, 'deleted', false, 'payload', '{"title":"Plan B","body":"second"}'),
    jsonb_build_object('id', 'n3', 'kind', 'note', 'base_rev', 0, 'deleted', false, 'payload', 'not json at all')));
  perform pg_temp.assert_ok(public.list_deleted(v_share) = '[]'::jsonb, 'a share with nothing deleted has an empty trash');

  perform pg_temp.as_user('test-ben');
  perform public.push(v_share, jsonb_build_array(
    jsonb_build_object('id', 'n1', 'kind', 'note', 'base_rev', 1, 'deleted', false, 'payload', '{"title":"Plan A","body":"edited by ben"}')));
  perform pg_temp.as_user('test-ann');
  perform public.push(v_share, jsonb_build_array(
    jsonb_build_object('id', 'n2', 'kind', 'note', 'base_rev', 1, 'deleted', true, 'payload', ''),
    jsonb_build_object('id', 'n3', 'kind', 'note', 'base_rev', 1, 'deleted', true, 'payload', '')));

  perform pg_temp.as_user('test-ben');
  r := public.list_deleted(v_share);
  perform pg_temp.assert_ok(jsonb_array_length(r) = 2, 'two deleted notes are in the trash');
  x := (select e from jsonb_array_elements(r) e where e ->> 'id' = 'n2');
  perform pg_temp.assert_ok(x ->> 'title' = 'Plan B' and x ->> 'deleted_by' = 'test-ann' and (x ->> 'rev')::int = 2 and (x ->> 'from_rev')::int = 1
                        and (x ->> 'size')::int > 0 and x ->> 'kind' = 'note', 'an entry says what was deleted, by whom, its revision and the one to restore');
  perform pg_temp.assert_ok((select e ->> 'title' from jsonb_array_elements(r) e where e ->> 'id' = 'n3') is null,
                        'a payload that is not JSON has no title and is still listed');
  perform pg_temp.assert_ok(not exists (select 1 from jsonb_array_elements(r) e where e::text like '%@%'), 'no address is given, only the part before the @');
  perform pg_temp.assert_ok(jsonb_array_length(public.list_deleted(v_share, 1)) = 1 and jsonb_array_length(public.list_deleted(v_share, 0)) = 1
                        and jsonb_array_length(public.list_deleted(v_share, null)) = 2, 'the limit is 1 to 200, 100 when not given');

  -- who may look
  perform pg_temp.as_user('test-eve');
  perform pg_temp.expect_error('PT403', format('select public.list_deleted(%L)', v_share));
  perform pg_temp.expect_error('PT403', format('select public.purge_deleted(%L, %L)', v_share, 'n2'));
  perform pg_temp.expect_error('PT403', format('select public.activity(%L)', v_share));
  perform pg_temp.as_user(null);
  perform pg_temp.expect_error('PT401', format('select public.list_deleted(%L)', v_share));
  perform pg_temp.expect_error('PT401', format('select public.activity(%L)', v_share));

  -- restore: the text from get_rev, pushed with the tombstone's revision as the base
  perform pg_temp.as_user('test-ben');
  v_text := public.get_rev(v_share, 'n2', 1);
  perform pg_temp.assert_ok(v_text like '%Plan B%', 'the text of a deleted note is there for get_rev');
  r := public.push(v_share, jsonb_build_array(
    jsonb_build_object('id', 'n2', 'kind', 'note', 'base_rev', 2, 'deleted', false, 'payload', v_text)));
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'accepted') = 1 and jsonb_array_length(r -> 'conflicts') = 0, 'the restoring push is accepted');
  perform pg_temp.assert_ok((select not deleted and rev = 3 and payload = v_text from sync.docs where scope_id = v_share and id = 'n2'),
                        'the note is alive again as a new revision');
  perform pg_temp.assert_ok(not exists (select 1 from jsonb_array_elements(public.list_deleted(v_share)) e where e ->> 'id' = 'n2'),
                        'a restored note is not in the trash any more');

  -- purge: the owner only, and only what is deleted
  perform pg_temp.expect_error('PT403', format('select public.purge_deleted(%L, %L)', v_share, 'n3'));
  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT404', format('select public.purge_deleted(%L, %L)', v_share, 'n1'));      -- alive
  perform pg_temp.expect_error('PT404', format('select public.purge_deleted(%L, %L)', v_share, 'nothing'));  -- not there
  v_used := (select used_bytes from sync.profiles where user_id = 'test-ann');
  perform public.purge_deleted(v_share, 'n3');
  perform pg_temp.assert_ok(not exists (select 1 from jsonb_array_elements(public.list_deleted(v_share)) e where e ->> 'id' = 'n3'),
                        'a purged note is not in the trash any more');
  perform pg_temp.assert_ok((select deleted from sync.docs where scope_id = v_share and id = 'n3'), 'the tombstone stays');
  perform pg_temp.assert_ok((select used_bytes from sync.profiles where user_id = 'test-ann') < v_used
                        and (select used_bytes from sync.profiles where user_id = 'test-ann') = sync.recount('test-ann'),
                        'the space goes back to the owner, and the count is still right');
  v_used := (select used_bytes from sync.profiles where user_id = 'test-ann');
  perform public.purge_deleted(v_share, 'n3');   -- again: nothing left to drop, and no harm
  perform pg_temp.assert_ok((select used_bytes from sync.profiles where user_id = 'test-ann') = v_used, 'purging twice changes nothing');
  -- a deleted note that was edited after (a clash) can still be restored over, and an edit of a purged tombstone is a normal push
  r := public.push(v_share, jsonb_build_array(
    jsonb_build_object('id', 'n3', 'kind', 'note', 'base_rev', 2, 'deleted', false, 'payload', '{"title":"Plan C","body":"again"}')));
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'accepted') = 1, 'a doc whose trash was emptied can be created again');

  -- ── D6: the activity feed ───────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-ann');
  perform public.push(v_share, jsonb_build_array(
    jsonb_build_object('id', 'n1', 'kind', 'note', 'base_rev', 2, 'deleted', true, 'payload', '')));
  -- Everything above happened in one transaction, so every row has the same time: give them distinct ones, in the order they were made
  update sync.docs set updated_at = timestamp '2026-01-01 00:00' + seq * interval '1 minute' where scope_id = v_share;
  update sync.doc_revs v set updated_at = (select d.updated_at - (d.rev - v.rev) * interval '1 second' from sync.docs d where d.scope_id = v.scope_id and d.id = v.id)
    where v.scope_id = v_share;
  perform pg_temp.as_user('test-ben');
  r := public.activity(v_share);
  perform pg_temp.assert_ok(r -> 0 ->> 'id' = 'n1' and r -> 0 ->> 'event' = 'deleted' and r -> 0 ->> 'by' = 'test-ann' and r -> 0 ->> 'title' = 'Plan A',
                        'the newest entry is the deletion of n1 by ann, with the title of its last live revision');
  perform pg_temp.assert_ok(exists (select 1 from jsonb_array_elements(r) e where e ->> 'id' = 'n2' and e ->> 'event' = 'created' and e ->> 'by' = 'test-ann' and e ->> 'title' = 'Plan B')
                        and exists (select 1 from jsonb_array_elements(r) e where e ->> 'id' = 'n2' and e ->> 'event' = 'edited' and e ->> 'by' = 'test-ben')
                        and exists (select 1 from jsonb_array_elements(r) e where e ->> 'id' = 'n1' and e ->> 'event' = 'edited' and e ->> 'by' = 'test-ben'),
                        'who created, who restored and who edited are there');
  perform pg_temp.assert_ok(not exists (select 1 from jsonb_array_elements(r) e where e::text like '%@%'), 'no address is given, only the part before the @');
  perform pg_temp.assert_ok((select bool_and(a >= b) from (select (e ->> 'at')::timestamptz as a, lead((e ->> 'at')::timestamptz) over (order by ord) as b
                                                           from jsonb_array_elements(r) with ordinality t(e, ord)) s where b is not null), 'newest first');
  perform pg_temp.assert_ok(jsonb_array_length(public.activity(v_share, 2)) = 2 and jsonb_array_length(public.activity(v_share, 0)) = 1
                        and jsonb_array_length(public.activity(v_share, 1000)) <= 200, 'the limit is 1 to 200');
  perform pg_temp.assert_ok(public.activity(v_share, 2) = (select jsonb_agg(e order by ord) from (select e, ord from jsonb_array_elements(r) with ordinality t(e, ord) order by ord limit 2) s),
                        'a short list is the start of the long one');

  -- ── D7: the owner's plan ends ───────────────────────────────────────────────────────────────────────────────────────────
  update sync.profiles set tier = 'free' where user_id = 'test-ann';
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT411', format('select public.pull(%L, 0, 10)', v_share));
  perform pg_temp.expect_error('PT411', format('select public.push(%L, %L::jsonb)', v_share, '[]'));
  perform pg_temp.expect_error('PT411', format('select public.head(%L)', v_share));
  perform pg_temp.expect_error('PT411', format('select public.list_members(%L)', v_share));
  perform pg_temp.expect_error('PT411', format('select public.list_deleted(%L)', v_share));
  perform pg_temp.expect_error('PT411', format('select public.activity(%L)', v_share));
  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT402', format('select public.pull(%L, 0, 10)', v_share));                    -- the owner's own plan
  perform pg_temp.as_user('test-cy');
  perform pg_temp.expect_error('PT411', format('select public.accept_invite(%L)', v_inv2));                   -- an invitation to a share whose owner lapsed
  perform pg_temp.assert_ok((select state from sync.invites where id = v_inv2) = 'open', 'and it stays open');
  update sync.profiles set tier = 'paid' where user_id = 'test-ann';

  -- a member's own plan is still PT402, whoever's share it is
  update sync.profiles set tier = 'free' where user_id = 'test-ben';
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT402', format('select public.pull(%L, 0, 10)', v_share));
  update sync.profiles set tier = 'paid' where user_id = 'test-ben';
  perform pg_temp.assert_ok(jsonb_typeof(public.pull(v_share, 0, 10) -> 'docs') = 'array', 'and a paid owner and member sync again');

  -- a member can leave a share whose owner lapsed, and a lapsed owner can still end it
  update sync.profiles set tier = 'free' where user_id = 'test-ann';
  perform pg_temp.as_user('test-ben');
  perform public.leave_share(v_share);
  perform pg_temp.as_user('test-ann');
  perform pg_temp.expect_error('PT402', format('select public.create_share(%L)', 'Second'));
  perform public.stop_sharing(v_share);
  perform pg_temp.assert_ok(not exists (select 1 from sync.scopes where id = v_share), 'the owner of a lapsed share can end it');
  update sync.profiles set tier = 'paid' where user_id = 'test-ann';

  -- ── Who may call them ───────────────────────────────────────────────────────────────────────────────────────────────────
  for v_fn in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname in ('list_deleted', 'purge_deleted', 'activity') loop
    perform pg_temp.assert_ok(has_function_privilege('authenticated', v_fn, 'execute'), v_fn || ' can be called by a signed-in user');
    perform pg_temp.assert_ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = v_fn::regprocedure and a.grantee = 0),
                          v_fn || ' is not open to PUBLIC');
    perform pg_temp.assert_ok(not exists (select 1 from pg_roles where rolname = 'anonymous') or not has_function_privilege('anonymous', v_fn, 'execute'),
                          v_fn || ' cannot be called without signing in');
  end loop;
  perform pg_temp.assert_ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                              where n.nspname = 'public' and p.proname in ('list_deleted', 'purge_deleted', 'activity')) = 3, 'all three functions exist');
  perform pg_temp.assert_ok(not has_function_privilege('authenticated', 'sync.title_of(text)', 'execute'), 'the helper is not callable from outside');

  delete from sync.invites where invited_by like 'test-%' or email like '%@test.invalid';
  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.gone_members where user_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';
  delete from sync.deleted_users where user_id like 'test-%';
  raise notice 'all share trash tests passed';
end $$;
