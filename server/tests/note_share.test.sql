-- Tests of migration 011 (a share of one note): the new doc kind `meta`, and that nothing else treats it as a note. Run it, like the
-- others, on a Neon BRANCH of the project that has migrations 001 to 011, never on main by hand:
--
--   psql "$BRANCH_CONNECTION_STRING" -v ON_ERROR_STOP=1 -f server/tests/note_share.test.sql
--
-- (Through the Neon tools: the helper functions and the DO block as separate statements of one transaction.) It makes users called
-- `test-...`, signs in as them with the `request.jwt.claims` the Data API sets, and removes them again at the end. It stops with an error
-- that starts with FAILED at the first thing that is wrong, and ends with `all note share tests passed`.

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
  r       jsonb;
  v_meta  text := '{"v":1,"type":"note","note":"n1"}';
begin
  delete from sync.invites where invited_by like 'test-%' or email like '%@test.invalid';
  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.gone_members where user_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';
  delete from sync.deleted_users where user_id like 'test-%';

  perform pg_temp.as_user('test-ann');
  perform public.ensure_profile();
  perform pg_temp.as_user('test-ben');
  perform public.ensure_profile();
  update sync.profiles set tier = 'paid' where user_id like 'test-%';

  perform pg_temp.as_user('test-ann');
  v_share := public.create_share('Plan');
  v_inv := public.invite(v_share, 'test-ben@test.invalid');
  perform pg_temp.as_user('test-ben');
  perform public.accept_invite(v_inv);

  -- the sign and the note go in together, and are the same as any other doc afterwards
  perform pg_temp.as_user('test-ann');
  r := public.push(v_share, jsonb_build_array(
    jsonb_build_object('id', 'meta', 'kind', 'meta', 'base_rev', 0, 'deleted', false, 'payload', v_meta),
    jsonb_build_object('id', 'n1', 'kind', 'note', 'base_rev', 0, 'deleted', false, 'payload', '{"title":"Plan","body":"first"}')));
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'accepted') = 2 and jsonb_array_length(r -> 'conflicts') = 0, 'a doc of kind meta is accepted');
  perform pg_temp.assert_ok((select kind = 'meta' and payload = v_meta and rev = 1 from sync.docs where scope_id = v_share and id = 'meta'),
                        'it is stored as it was sent');
  perform pg_temp.as_user('test-ben');
  perform pg_temp.assert_ok((select count(*) = 1 from jsonb_array_elements(public.pull(v_share, 0) -> 'docs') d where d ->> 'kind' = 'meta' and d ->> 'payload' = v_meta),
                        'a member pulls it with the rest');

  -- the other kinds still work and a kind nobody knows is still refused
  perform pg_temp.as_user('test-ann');
  for v_meta in select unnest(array['note', 'tasklist', 'taskindex', 'folders']) loop
    r := public.push(v_share, jsonb_build_array(
      jsonb_build_object('id', 'k-' || v_meta, 'kind', v_meta, 'base_rev', 0, 'deleted', false, 'payload', '{}')));
    perform pg_temp.assert_ok(jsonb_array_length(r -> 'accepted') = 1, 'kind ' || v_meta || ' is still accepted');
  end loop;
  perform pg_temp.expect_error('PT400', format('select public.push(%L, %L::jsonb)', v_share,
    '[{"id":"x","kind":"meta2","base_rev":0,"deleted":false,"payload":"{}"}]'));
  perform pg_temp.expect_error('PT400', format('select public.push(%L, %L::jsonb)', v_share,
    '[{"id":"x y","kind":"meta","base_rev":0,"deleted":false,"payload":"{}"}]'));

  -- the sign is not a note: not in the shared trash and not in the activity, even deleted
  perform public.push(v_share, jsonb_build_array(
    jsonb_build_object('id', 'meta', 'kind', 'meta', 'base_rev', 1, 'deleted', true, 'payload', '')));
  perform pg_temp.assert_ok(not exists (select 1 from jsonb_array_elements(public.list_deleted(v_share)) e where e ->> 'id' = 'meta'),
                        'a deleted sign is not in the Deleted list');
  perform pg_temp.assert_ok(not exists (select 1 from jsonb_array_elements(public.activity(v_share)) e where e ->> 'id' = 'meta'),
                        'the sign is not in the activity');

  delete from sync.invites where invited_by like 'test-%' or email like '%@test.invalid';
  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.gone_members where user_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';
  delete from sync.deleted_users where user_id like 'test-%';
  raise notice 'all note share tests passed';
end $$;
