-- Tests of migration 012 (a vault renamed for every device). Run it, like the others, on a Neon BRANCH of the project that has migrations
-- 001 to 012, never on main by hand:
--
--   psql "$BRANCH_CONNECTION_STRING" -v ON_ERROR_STOP=1 -f server/tests/rename_vault.test.sql
--
-- (Through the Neon tools: the helper functions and the DO block as separate statements of one transaction.) It makes users called
-- `test-...`, signs in as them with the `request.jwt.claims` the Data API sets, and removes them again at the end. It stops with an error
-- that starts with FAILED at the first thing that is wrong, and ends with `all rename vault tests passed`.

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
  v_vault uuid;
  v_share uuid;
  v_seq   bigint;
begin
  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';

  perform pg_temp.as_user('test-ann');
  perform public.ensure_profile();
  perform pg_temp.as_user('test-ben');
  perform public.ensure_profile();
  update sync.profiles set tier = 'paid' where user_id in ('test-ann', 'test-ben');
  perform pg_temp.as_user('test-ann');
  v_vault := public.create_vault('Notes');
  v_share := public.create_share('Trip');

  -- the owner renames it, and every device of the account sees that; spaces around the name go
  select seq into v_seq from sync.scopes where id = v_vault;
  perform public.rename_vault(v_vault, '  Work  ');
  perform pg_temp.assert_ok((select name = 'Work' and seq = v_seq from sync.scopes where id = v_vault), 'the vault has the new name, and no new seq');
  perform pg_temp.assert_ok(public.list_scopes()::text like '%"Work"%', 'list_scopes gives the new name');

  -- a name that cannot be
  perform pg_temp.expect_error('PT400', format('select public.rename_vault(%L, %L)', v_vault, '   '));
  perform pg_temp.expect_error('PT400', format('select public.rename_vault(%L, null)', v_vault));
  perform pg_temp.expect_error('PT400', format('select public.rename_vault(%L, repeat(%L, 201))', v_vault, 'x'));
  -- not a share, not a vault that is not there
  perform pg_temp.expect_error('PT403', format('select public.rename_vault(%L, %L)', v_share, 'Mine'));
  perform pg_temp.expect_error('PT403', format('select public.rename_vault(%L, %L)', gen_random_uuid(), 'Mine'));

  -- somebody else's, and nobody signed in
  perform pg_temp.as_user('test-ben');
  perform pg_temp.expect_error('PT403', format('select public.rename_vault(%L, %L)', v_vault, 'Mine'));
  perform pg_temp.as_user(null);
  perform pg_temp.expect_error('PT401', format('select public.rename_vault(%L, %L)', v_vault, 'Mine'));

  -- a name is free: an account whose plan ended can still rename
  update sync.profiles set tier = 'free' where user_id = 'test-ann';
  perform pg_temp.as_user('test-ann');
  perform public.rename_vault(v_vault, 'Home');
  perform pg_temp.assert_ok((select name = 'Home' from sync.scopes where id = v_vault)
                        and (select name = 'Trip' from sync.scopes where id = v_share), 'only the vault that was asked for has changed');

  perform pg_temp.assert_ok(has_function_privilege('authenticated', 'public.rename_vault(uuid, text)', 'execute'), 'a signed-in user can call it');
  perform pg_temp.assert_ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                                         where p.oid = 'public.rename_vault(uuid, text)'::regprocedure and a.grantee = 0), 'it is not open to PUBLIC');
  perform pg_temp.assert_ok(not exists (select 1 from pg_roles where rolname = 'anonymous')
                            or not has_function_privilege('anonymous', 'public.rename_vault(uuid, text)', 'execute'), 'nor to someone who is not signed in');

  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.gone_members where user_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';
  raise notice 'all rename vault tests passed';
end $$;
