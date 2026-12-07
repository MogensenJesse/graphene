-- server/tests/sync.test.sql
-- Tests of the sync functions (migrations 001 to 007; sharing, 008, is tested by share.test.sql). Run it on a Neon BRANCH of the project, never on main by hand:
--
--   psql "$BRANCH_CONNECTION_STRING" -v ON_ERROR_STOP=1 -f server/tests/sync.test.sql
--
-- (or paste the two statements into the Neon SQL editor of the branch). It makes users called `test-...`, signs in as them by setting the
-- same `request.jwt.claims` the Data API sets, and removes them again at the end. It stops with an error that starts with FAILED at the
-- first thing that is wrong, and ends with `all sync tests passed`.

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
  v_scope uuid;
  v_q     uuid;
  r       jsonb;
  q       text;
  i       integer;
  v_fn    text;
  v_head  bigint;
  v_auth  uuid;
  v_gone  text;
  v_mail  text;
  v_keep  uuid;
  v_c     uuid;
begin
  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';
  delete from sync.deleted_users where user_id like 'test-%';

  -- ── Signing in and the plan ─────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user(null);
  perform pg_temp.expect_error('PT401', 'select public.ensure_profile()');

  perform pg_temp.as_user('test-free');
  r := public.ensure_profile();
  perform pg_temp.assert_ok(r ->> 'tier' = 'free' and (r ->> 'used_bytes')::bigint = 0 and (r ->> 'quota_bytes')::bigint = 262144000,
                        'a new account is free, empty, with the 250 MB limit');
  perform pg_temp.expect_error('PT402', 'select public.create_vault(''x'')');

  perform pg_temp.as_user('test-paid');
  perform public.ensure_profile();
  perform pg_temp.as_user('test-other');
  perform public.ensure_profile();
  update sync.profiles set tier = 'paid' where user_id in ('test-paid', 'test-other');

  -- ── Push, pull, conflicts ───────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-paid');
  v_scope := public.create_vault('Notes');
  r := public.push(v_scope, '[{"id":"a","kind":"note","base_rev":0,"payload":"one","deleted":false},
                              {"id":"b","kind":"note","base_rev":0,"payload":"two","deleted":false}]');
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'accepted') = 2 and (r ->> 'head')::int = 2, 'two new docs are accepted with seq 1 and 2');
  r := public.pull(v_scope, 0, 200);
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'docs') = 2 and not (r ->> 'more')::boolean, 'pull gives both docs');
  r := public.pull(v_scope, 1, 200);
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'docs') = 1 and r -> 'docs' -> 0 ->> 'id' = 'b', 'pull gives only what is after the cursor');
  perform pg_temp.assert_ok(public.head(v_scope) = 2 and public.head(v_scope) = (public.pull(v_scope, 0, 200) ->> 'head')::bigint,
                        'head gives the newest seq, the one pull reports');

  r := public.push(v_scope, '[{"id":"a","kind":"note","base_rev":0,"payload":"stale","deleted":false}]');
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'accepted') = 0 and r -> 'conflicts' -> 0 ->> 'id' = 'a'
                        and (r -> 'conflicts' -> 0 ->> 'rev')::int = 1 and (r -> 'conflicts' -> 0) - 'id' - 'rev' - 'seq' = '{}'::jsonb,
                        'a stale base_rev comes back as a conflict that names the doc and its revision, without its text');
  r := public.push(v_scope, '[{"id":"a","kind":"note","base_rev":1,"payload":"one!","deleted":false}]');
  perform pg_temp.assert_ok((r -> 'accepted' -> 0 ->> 'rev')::int = 2, 'the right base_rev is accepted as revision 2');
  perform pg_temp.assert_ok(public.head(v_scope) = 3, 'head moves with a push that was accepted');
  perform pg_temp.assert_ok(public.get_rev(v_scope, 'a', 1) = 'one' and public.get_rev(v_scope, 'a', 2) = 'one!'
                        and public.get_rev(v_scope, 'a', 9) is null, 'get_rev gives an old and the current revision, and null for none');
  r := public.list_revs(v_scope, 'a');
  perform pg_temp.assert_ok(jsonb_array_length(r) = 2
                        and (r -> 0 ->> 'rev')::int = 2 and (r -> 0 ->> 'current')::boolean and (r -> 0 ->> 'size')::int = 4
                        and (r -> 1 ->> 'rev')::int = 1 and not (r -> 1 ->> 'current')::boolean and (r -> 1 ->> 'size')::int = 3
                        and r -> 0 ->> 'updated_by' = 'test-paid' and r -> 1 ->> 'updated_by' = 'test-paid'
                        and (r -> 0 ->> 'updated_at')::timestamptz is not null,
                        'list_revs gives the current revision first, then the old ones, with who saved them and how big they are');
  perform pg_temp.assert_ok(public.list_revs(v_scope, 'no-such-doc') = '[]'::jsonb, 'list_revs of a doc that is not there is empty');

  -- all or nothing
  perform pg_temp.expect_error('PT400', format('select public.push(%L, %L::jsonb)', v_scope,
    '[{"id":"c","kind":"note","base_rev":0,"payload":"ok","deleted":false},{"id":"d","kind":"nope","base_rev":0,"payload":"x","deleted":false}]'));
  perform pg_temp.assert_ok(not exists (select 1 from sync.docs where scope_id = v_scope and id = 'c')
                        and (select seq from sync.scopes where id = v_scope) = 3, 'a push with one bad change stores nothing');

  -- what a push may contain: one change per doc, and a doc id of at most 64 letters, digits, _ and -
  perform pg_temp.expect_error('PT400', format('select public.push(%L, %L::jsonb)', v_scope,
    '[{"id":"dup","kind":"note","base_rev":0,"payload":"1","deleted":false},{"id":"dup","kind":"note","base_rev":0,"payload":"2","deleted":false}]'));
  perform pg_temp.expect_error('PT400', format('select public.push(%L, %L::jsonb)', v_scope,
    '[{"kind":"note","base_rev":0,"payload":"x","deleted":false}]'));
  foreach q in array array['../x', '', 'a b', 'é', repeat('x', 65)] loop
    perform pg_temp.expect_error('PT400', format('select public.push(%L, %L::jsonb)', v_scope,
      jsonb_build_array(jsonb_build_object('id', q, 'kind', 'note', 'base_rev', 0, 'payload', 'x', 'deleted', false))::text));
  end loop;
  perform pg_temp.assert_ok(not exists (select 1 from sync.docs where scope_id = v_scope and id = 'dup'), 'a push with a doc twice stores nothing');
  perform public.push(v_scope, jsonb_build_array(jsonb_build_object('id', repeat('x', 64), 'kind', 'note', 'base_rev', 0,
                                                                    'payload', 'x', 'deleted', false)));

  -- ── Who may call what ───────────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user(null);
  perform pg_temp.expect_error('PT401', format('select public.head(%L)', v_scope));
  perform pg_temp.as_user('test-other');
  foreach q in array array[
    format('select public.head(%L)', v_scope),
    format('select public.pull(%L)', v_scope),
    format('select public.push(%L, %L::jsonb)', v_scope, '[]'),
    format('select public.get_rev(%L, %L, 1)', v_scope, 'a'),
    format('select public.list_revs(%L, %L)', v_scope, 'a'),
    format('select public.missing_blobs(%L, %L::text[])', v_scope, '{x}'),
    format('select public.put_blob(%L, %L, %L)', v_scope, 'x.png', 'AAAA'),
    format('select public.get_blob(%L, %L)', v_scope, 'x.png'),
    format('select public.collect_blobs(%L)', v_scope),
    format('select public.delete_vault(%L)', v_scope)] loop
    perform pg_temp.expect_error('PT403', q);
  end loop;
  perform pg_temp.assert_ok(jsonb_array_length(public.list_scopes()) = 0, 'a non-member sees no scopes');

  -- ── Old revisions ───────────────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-paid');
  perform public.push(v_scope, '[{"id":"r","kind":"note","base_rev":0,"payload":"v0","deleted":false}]');
  for i in 1..40 loop
    perform public.push(v_scope, jsonb_build_array(jsonb_build_object('id', 'r', 'kind', 'note', 'base_rev', i,
                                                                      'payload', 'v' || i, 'deleted', false)));
  end loop;
  perform pg_temp.assert_ok((select count(*) from sync.doc_revs where scope_id = v_scope and id = 'r') = 30, 'a doc keeps 30 old revisions');
  perform pg_temp.assert_ok(public.get_rev(v_scope, 'r', 10) is null and public.get_rev(v_scope, 'r', 11) = 'v10', 'the oldest ones are the ones that go');

  perform public.push(v_scope, jsonb_build_array(jsonb_build_object('id', 'big', 'kind', 'note', 'base_rev', 0,
                                                                    'payload', repeat('y', 300000), 'deleted', false)));
  for i in 1..10 loop
    perform public.push(v_scope, jsonb_build_array(jsonb_build_object('id', 'big', 'kind', 'note', 'base_rev', i,
                                                                      'payload', repeat('y', 300000) || i, 'deleted', false)));
  end loop;
  perform pg_temp.assert_ok((select count(*) from sync.doc_revs where scope_id = v_scope and id = 'big') = 5,
                        'a big doc keeps its newest 5 revisions and no more than 1 MB beyond them');

  -- a delete keeps only the last live revision
  perform public.push(v_scope, jsonb_build_array(jsonb_build_object('id', 'r', 'kind', 'note', 'base_rev', 41,
                                                                    'payload', '', 'deleted', true)));
  perform pg_temp.assert_ok((select count(*) from sync.doc_revs where scope_id = v_scope and id = 'r') = 1
                        and public.get_rev(v_scope, 'r', 41) = 'v40', 'a delete keeps just the last live revision');
  r := public.list_revs(v_scope, 'r');
  perform pg_temp.assert_ok(jsonb_array_length(r) = 1 and (r -> 0 ->> 'rev')::int = 41 and not (r -> 0 ->> 'current')::boolean,
                        'a deleted doc lists only its last live revision, which is not the current one');

  -- ── Images and the push size ────────────────────────────────────────────────────────────────────────────────────────────
  perform public.put_blob(v_scope, 'a.png', 'QUJD');
  perform public.put_blob(v_scope, 'a.png', 'QUJD'); -- again: kept as it is, costs nothing
  perform pg_temp.assert_ok(public.missing_blobs(v_scope, array['a.png', 'b.png']) = '["b.png"]'::jsonb and public.get_blob(v_scope, 'a.png') = 'QUJD',
                        'an image is stored once and found again');
  perform pg_temp.expect_error('PT400', format('select public.put_blob(%L, %L, %L)', v_scope, '../x', 'QUJD'));
  perform pg_temp.expect_error('PT400', format('select public.push(%L, %L::jsonb)', v_scope,
    (select jsonb_agg(jsonb_build_object('id', 'huge' || n, 'kind', 'note', 'base_rev', 0, 'payload', repeat('z', 6000000), 'deleted', false))
       from generate_series(1, 3) n)::text));
  perform pg_temp.expect_error('PT400', format('select public.missing_blobs(%L, array(select ''n'' || g from generate_series(1, 5001) g))', v_scope));
  perform pg_temp.assert_ok(jsonb_array_length(public.missing_blobs(v_scope, array(select 'n' || g from generate_series(1, 5000) g))) = 5000,
                        'five thousand image names are one question');

  -- the 4 MB window of a pull is counted in bytes (three docs of 2 MB, 1 million characters each: two fit)
  v_head := (select seq from sync.scopes where id = v_scope);
  perform public.push(v_scope, (select jsonb_agg(jsonb_build_object('id', 'p' || g, 'kind', 'note', 'base_rev', 0,
                                                                    'payload', repeat('é', 1000000), 'deleted', false))
                                  from generate_series(1, 3) g));
  r := public.pull(v_scope, v_head, 200);
  perform pg_temp.assert_ok(jsonb_array_length(r -> 'docs') = 2 and (r ->> 'more')::boolean, 'a pull stops at 4 MB of text counted in bytes and says there is more');

  -- ── The push rate: 120 a minute, 100 MB a minute ────────────────────────────────────────────────────────────────────────
  update sync.profiles set push_window = now(), push_count = 119, push_bytes = 0 where user_id = 'test-paid';
  perform public.push(v_scope, '[]'); -- the 120th of the minute
  perform pg_temp.expect_error('PT429', format('select public.push(%L, %L::jsonb)', v_scope, '[]'));
  update sync.profiles set push_window = now() - interval '2 minutes' where user_id = 'test-paid';
  perform public.push(v_scope, '[]');
  perform pg_temp.assert_ok((select push_count from sync.profiles where user_id = 'test-paid') = 1, 'the count starts again when the minute is over');
  update sync.profiles set push_window = now(), push_count = 1, push_bytes = 99999000 where user_id = 'test-paid';
  perform pg_temp.expect_error('PT429', format('select public.push(%L, %L::jsonb)', v_scope,
    jsonb_build_array(jsonb_build_object('id', 'rate', 'kind', 'note', 'base_rev', 0, 'payload', repeat('r', 2000), 'deleted', false))::text));
  perform pg_temp.assert_ok(not exists (select 1 from sync.docs where scope_id = v_scope and id = 'rate'), 'a push over the rate stores nothing');
  update sync.profiles set push_window = null, push_count = 0, push_bytes = 0 where user_id = 'test-paid';

  -- ── Unused images are collected (007) ───────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-other');
  v_c := public.create_vault('Collect');
  -- A: a live note names it. B: only an older version of a live note does. C: only a deleted note did. D: nothing does. E: nothing does
  -- but it is young. F: nothing does but a device just asked for it. G: a note names it in other capitals. K and J: one note names both
  -- as 'K.J.png'. P: not a name the app makes. All but E are made 40 days old.
  perform public.push(v_c, jsonb_build_array(
    jsonb_build_object('id', 'n1', 'kind', 'note', 'base_rev', 0, 'deleted', false,
                       'payload', '{"body":"![](../attachments/AAAAAAAAAA.png) and attachments/gggggggggg.PNG"}'),
    jsonb_build_object('id', 'n2', 'kind', 'note', 'base_rev', 0, 'deleted', false, 'payload', 'see attachments/BBBBBBBBBB.png'),
    jsonb_build_object('id', 'n3', 'kind', 'note', 'base_rev', 0, 'deleted', false, 'payload', 'attachments/CCCCCCCCCC.png'),
    jsonb_build_object('id', 'n4', 'kind', 'note', 'base_rev', 0, 'deleted', false, 'payload', 'x KKKKKKKKKK.JJJJJJJJJJ.png y'),
    jsonb_build_object('id', 'tl', 'kind', 'tasklist', 'base_rev', 0, 'deleted', false, 'payload', 'attachments/DDDDDDDDDD.png')));
  perform public.push(v_c, jsonb_build_array(
    jsonb_build_object('id', 'n2', 'kind', 'note', 'base_rev', 1, 'deleted', false, 'payload', 'no pictures now'),
    jsonb_build_object('id', 'n3', 'kind', 'note', 'base_rev', 1, 'deleted', true, 'payload', '')));
  foreach q in array array['AAAAAAAAAA.png', 'BBBBBBBBBB.png', 'CCCCCCCCCC.png', 'DDDDDDDDDD.png', 'EEEEEEEEEE.png', 'FFFFFFFFFF.png',
                           'GGGGGGGGGG.png', 'KKKKKKKKKK.png', 'JJJJJJJJJJ.png', 'photo.png'] loop
    perform public.put_blob(v_c, q, 'QUJD');
  end loop;
  update sync.blobs set created_at = now() - interval '40 days', seen_at = now() - interval '40 days'
    where scope_id = v_c and name <> 'EEEEEEEEEE.png';
  r := public.missing_blobs(v_c, array['FFFFFFFFFF.png', 'nothing-here.png']); -- apart from the checks: they would not see what it wrote
  perform pg_temp.assert_ok(r = '["nothing-here.png"]'::jsonb
                        and (select seen_at from sync.blobs where scope_id = v_c and name = 'FFFFFFFFFF.png') > now() - interval '1 minute'
                        and (select created_at from sync.blobs where scope_id = v_c and name = 'FFFFFFFFFF.png') < now() - interval '39 days'
                        and (select seen_at from sync.blobs where scope_id = v_c and name = 'AAAAAAAAAA.png') < now() - interval '39 days',
                        'asking for an image marks it as seen, and only that one; its creation time stays');

  r := public.collect_blobs(v_c);
  perform pg_temp.assert_ok(not (r ->> 'skipped')::boolean and (r ->> 'removed')::int = 2 and (r ->> 'freed')::bigint = 2 * (4 + sync.row_overhead())
                        and (select string_agg(name, ' ' order by name) from sync.blobs where scope_id = v_c)
                            = 'AAAAAAAAAA.png BBBBBBBBBB.png EEEEEEEEEE.png FFFFFFFFFF.png GGGGGGGGGG.png JJJJJJJJJJ.png KKKKKKKKKK.png photo.png',
                        'an old image that no note, no older version of a note and no recent question needs is removed, and only that');
  perform pg_temp.assert_ok((select used_bytes from sync.profiles where user_id = 'test-other') = sync.recount('test-other'),
                        'collecting frees what the images cost');
  r := public.collect_blobs(v_c);
  perform pg_temp.assert_ok((r ->> 'skipped')::boolean and (r ->> 'removed')::int = 0, 'a second call within 12 hours does nothing');

  -- the note that names A and G is deleted, and E has grown old: the next collection takes all three (A and G stay in the deleted note's
  -- kept version, which counts for nothing)
  perform public.push(v_c, jsonb_build_array(jsonb_build_object('id', 'n1', 'kind', 'note', 'base_rev', 1, 'deleted', true, 'payload', '')));
  update sync.blobs set created_at = now() - interval '40 days', seen_at = now() - interval '40 days' where scope_id = v_c and name = 'EEEEEEEEEE.png';
  update sync.scopes set collected_at = now() - interval '13 hours' where id = v_c;
  r := public.collect_blobs(v_c);
  perform pg_temp.assert_ok((r ->> 'removed')::int = 3
                        and (select string_agg(name, ' ' order by name) from sync.blobs where scope_id = v_c)
                            = 'BBBBBBBBBB.png FFFFFFFFFF.png JJJJJJJJJJ.png KKKKKKKKKK.png photo.png',
                        'the images of a deleted note go once they are old enough, a young one stays until it is');
  -- nothing old enough: the notes are not read (no change in what is stored either)
  update sync.scopes set collected_at = null where id = v_c;
  update sync.blobs set created_at = now(), seen_at = now() where scope_id = v_c;
  r := public.collect_blobs(v_c);
  perform pg_temp.assert_ok(not (r ->> 'skipped')::boolean and (r ->> 'removed')::int = 0
                        and (select count(*) from sync.blobs where scope_id = v_c) = 5, 'young images are never collected');
  perform pg_temp.as_user('test-paid');
  perform pg_temp.expect_error('PT403', format('select public.collect_blobs(%L)', v_c));
  perform pg_temp.as_user(null);
  perform pg_temp.expect_error('PT401', format('select public.collect_blobs(%L)', v_c));
  perform pg_temp.as_user('test-other');
  perform public.delete_vault(v_c);

  -- ── The storage limit ───────────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-other');
  v_q := public.create_vault('Q');
  update sync.profiles set quota_bytes = 50000 where user_id = 'test-other';
  perform public.push(v_q, jsonb_build_array(jsonb_build_object('id', 'q1', 'kind', 'note', 'base_rev', 0,
                                                                'payload', repeat('a', 30000), 'deleted', false)));
  perform pg_temp.assert_ok((public.ensure_profile() ->> 'used_bytes')::bigint = 30000 + sync.row_overhead(),
                        'the account counts what is stored, and what each row costs');
  perform pg_temp.expect_error('PT413', format('select public.push(%L, %L::jsonb)', v_q,
    jsonb_build_array(jsonb_build_object('id', 'q2', 'kind', 'note', 'base_rev', 0, 'payload', repeat('b', 30000), 'deleted', false))::text));
  perform pg_temp.expect_error('PT413', format('select public.push(%L, %L::jsonb)', v_q,
    jsonb_build_array(jsonb_build_object('id', 'q3', 'kind', 'note', 'base_rev', 0, 'payload', repeat('c', 5000), 'deleted', false),
                      jsonb_build_object('id', 'q4', 'kind', 'note', 'base_rev', 0, 'payload', repeat('d', 20000), 'deleted', false))::text));
  perform pg_temp.assert_ok(not exists (select 1 from sync.docs where scope_id = v_q and id in ('q2', 'q3', 'q4'))
                        and (public.ensure_profile() ->> 'used_bytes')::bigint = 30000 + sync.row_overhead()
                        and (select seq from sync.scopes where id = v_q) = 1, 'a push over the limit stores nothing, not even its first change');
  perform pg_temp.expect_error('PT413', format('select public.put_blob(%L, %L, %L)', v_q, 'big.png', repeat('A', 30000)));
  perform public.put_blob(v_q, 'small.png', repeat('A', 100));
  perform public.put_blob(v_q, 'small.png', repeat('A', 100));
  perform pg_temp.assert_ok((public.ensure_profile() ->> 'used_bytes')::bigint = 30100 + 2 * sync.row_overhead(),
                        'a small image fits and is counted once');
  -- empty rows are not free: ten tombstones cost ten rows
  perform public.push(v_q, (select jsonb_agg(jsonb_build_object('id', 't' || g, 'kind', 'note', 'base_rev', 0, 'payload', '', 'deleted', true))
                              from generate_series(1, 10) g));
  perform pg_temp.assert_ok((public.ensure_profile() ->> 'used_bytes')::bigint = 30100 + 12 * sync.row_overhead(), 'ten empty tombstones cost ten rows');
  -- over the limit, a push that frees space and the delete of a doc are never refused (a delete keeps the last live text as a revision,
  -- which is one row more), and a push that grows is
  update sync.profiles set quota_bytes = 20000 where user_id = 'test-other';
  perform public.push(v_q, jsonb_build_array(jsonb_build_object('id', 'q1', 'kind', 'note', 'base_rev', 1, 'payload', '', 'deleted', true)));
  perform pg_temp.assert_ok((select deleted from sync.docs where scope_id = v_q and id = 'q1'), 'an account over its limit can delete a doc');
  perform pg_temp.expect_error('PT413', format('select public.push(%L, %L::jsonb)', v_q,
    jsonb_build_array(jsonb_build_object('id', 'q9', 'kind', 'note', 'base_rev', 0, 'payload', 'x', 'deleted', false))::text));
  perform pg_temp.expect_error('PT413', format('select public.push(%L, %L::jsonb)', v_q,
    jsonb_build_array(jsonb_build_object('id', 't1', 'kind', 'note', 'base_rev', 1, 'payload', 'back', 'deleted', false))::text));
  -- and the server copy can be deleted whatever the plan
  update sync.profiles set tier = 'free' where user_id = 'test-other';
  perform pg_temp.expect_error('PT402', format('select public.head(%L)', v_q)); -- the plan check is the same as pull's
  perform public.delete_vault(v_q);
  perform pg_temp.assert_ok((public.ensure_profile() ->> 'used_bytes')::bigint = 0
                        and not exists (select 1 from sync.scopes where id = v_q)
                        and not exists (select 1 from sync.blobs where scope_id = v_q), 'deleting a vault frees everything it held');

  -- ── At most 20 vaults ───────────────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user('test-paid');
  for i in 1..19 loop
    perform public.create_vault('v' || i); -- 'Notes' and these make 20
  end loop;
  perform pg_temp.expect_error('PT400', 'select public.create_vault(''one too many'')');
  perform public.delete_vault((select id from sync.scopes where owner_id = 'test-paid' and name = 'v1'));
  perform public.create_vault('again');
  perform pg_temp.assert_ok(jsonb_array_length(public.list_scopes()) = 20, 'an account has at most 20 vaults, and a new one fits after one is deleted');

  -- ── The counter matches the tables ──────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.assert_ok((select used_bytes from sync.profiles where user_id = 'test-paid') = sync.recount('test-paid')
                        and (select used_bytes from sync.profiles where user_id = 'test-other') = sync.recount('test-other'),
                        'used_bytes equals what is really stored');

  -- ── Deleting an account (005) ───────────────────────────────────────────────────────────────────────────────────────────
  perform pg_temp.as_user(null);
  perform pg_temp.expect_error('PT401', 'select public.delete_account()');

  -- A person with a real sign-in account (a user, a session and an unused code in Neon Auth), two vaults (one with an image and an old
  -- revision), and a place in test-paid's vault
  v_auth := gen_random_uuid();
  v_gone := v_auth::text;
  v_mail := 'test-gone-' || v_gone || '@test.invalid';
  insert into neon_auth."user" (id, name, email, "emailVerified") values (v_auth, '', v_mail, true);
  insert into neon_auth.session (token, "expiresAt", "updatedAt", "userId")
    values ('test-token-' || v_gone, now() + interval '7 days', now(), v_auth);
  insert into neon_auth.verification (identifier, value, "expiresAt") values ('sign-in-otp-' || v_mail, 'x:0', now() + interval '5 minutes');
  perform pg_temp.as_user(v_gone);
  perform public.ensure_profile();
  update sync.profiles set tier = 'paid' where user_id = v_gone;
  v_scope := public.create_vault('Gone 1');
  v_q := public.create_vault('Gone 2');
  perform public.push(v_scope, '[{"id":"g1","kind":"note","base_rev":0,"payload":"bye","deleted":false}]');
  perform public.push(v_scope, '[{"id":"g1","kind":"note","base_rev":1,"payload":"bye again","deleted":false}]');
  perform public.put_blob(v_scope, 'g.png', 'AAAA');
  perform public.push(v_q, '[{"id":"g2","kind":"note","base_rev":0,"payload":"x","deleted":false}]');
  v_keep := (select id from sync.scopes where owner_id = 'test-paid' and name = 'Notes');
  insert into sync.members (scope_id, user_id, role) values (v_keep, v_gone, 'editor');

  -- a vault that someone else is a member of stops the delete, and nothing is removed
  insert into sync.members (scope_id, user_id, role) values (v_q, 'test-other', 'editor');
  perform pg_temp.expect_error('PT409', 'select public.delete_account()');
  perform pg_temp.assert_ok(exists (select 1 from sync.scopes where id = v_scope) and exists (select 1 from sync.scopes where id = v_q)
                        and exists (select 1 from sync.profiles where user_id = v_gone)
                        and exists (select 1 from neon_auth."user" where id = v_auth)
                        and not exists (select 1 from sync.deleted_users where user_id = v_gone), 'a refused account delete removes nothing');
  delete from sync.members where scope_id = v_q and user_id = 'test-other';

  perform public.delete_account();
  perform pg_temp.assert_ok(not exists (select 1 from sync.scopes where owner_id = v_gone)
                        and not exists (select 1 from sync.docs where scope_id in (v_scope, v_q))
                        and not exists (select 1 from sync.doc_revs where scope_id in (v_scope, v_q))
                        and not exists (select 1 from sync.blobs where scope_id in (v_scope, v_q))
                        and not exists (select 1 from sync.members where user_id = v_gone or scope_id in (v_scope, v_q))
                        and not exists (select 1 from sync.profiles where user_id = v_gone),
                        'deleting an account removes its vaults, docs, revisions, images, memberships and profile');
  perform pg_temp.assert_ok(not exists (select 1 from neon_auth."user" where id = v_auth)
                        and not exists (select 1 from neon_auth.session where "userId" = v_auth)
                        and not exists (select 1 from neon_auth.verification where identifier = 'sign-in-otp-' || v_mail),
                        'deleting an account removes the sign-in account, its sessions and its unused codes');
  perform pg_temp.assert_ok(exists (select 1 from sync.scopes where id = v_keep)
                        and (select count(*) from sync.members where scope_id = v_keep) = 1
                        and (select used_bytes from sync.profiles where user_id = 'test-paid') = sync.recount('test-paid'),
                        'what belongs to others is untouched');
  -- a token that is still valid cannot bring the profile back
  perform pg_temp.expect_error('PT401', 'select public.ensure_profile()');
  perform pg_temp.expect_error('PT403', format('select public.pull(%L)', v_scope));
  perform pg_temp.as_user('test-paid');
  perform pg_temp.expect_error('PT403', format('select public.pull(%L)', v_scope));

  -- F9: a push or an image for a vault that is gone says PT403. Here that is `require_member` answering; the case of a call that has
  -- passed it and then waits on the lock while the vault is deleted cannot happen in one transaction (see "Race" in server/README.md)
  perform pg_temp.as_user(v_gone);
  perform pg_temp.expect_error('PT403', format('select public.push(%L, %L::jsonb)', v_scope, '[]'));
  perform pg_temp.expect_error('PT403', format('select public.put_blob(%L, %L, %L)', v_scope, 'late.png', 'AAAA'));

  -- a free account can leave too, and the id of an account deleted more than a day ago is forgotten
  insert into sync.deleted_users (user_id, deleted_at) values ('test-old', now() - interval '2 days');
  perform pg_temp.as_user('test-free');
  perform public.delete_account();
  perform pg_temp.assert_ok(not exists (select 1 from sync.profiles where user_id = 'test-free')
                        and exists (select 1 from sync.deleted_users where user_id = 'test-free')
                        and not exists (select 1 from sync.deleted_users where user_id = 'test-old'),
                        'a free account can be deleted, and old ids are forgotten');
  perform pg_temp.expect_error('PT401', 'select public.ensure_profile()');

  -- ── Who may call the functions, and who may read the tables ─────────────────────────────────────────────────────────────
  for v_fn in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname in ('ensure_profile', 'create_vault', 'delete_vault', 'delete_account', 'list_scopes',
                                                            'pull', 'push', 'get_rev', 'list_revs', 'missing_blobs', 'put_blob', 'get_blob', 'collect_blobs', 'head') loop
    perform pg_temp.assert_ok(has_function_privilege('authenticated', v_fn, 'execute'), v_fn || ' can be called by a signed-in user');
    perform pg_temp.assert_ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = v_fn::regprocedure and a.grantee = 0),
                          v_fn || ' is not open to PUBLIC');
    perform pg_temp.assert_ok(not exists (select 1 from pg_roles where rolname = 'anonymous') or not has_function_privilege('anonymous', v_fn, 'execute'),
                          v_fn || ' cannot be called without signing in');
  end loop;
  for v_fn in select unnest(array['sync.profiles', 'sync.scopes', 'sync.members', 'sync.docs', 'sync.doc_revs', 'sync.blobs',
                                  'sync.deleted_users']) loop
    perform pg_temp.assert_ok(not has_table_privilege('authenticated', v_fn, 'select, insert, update, delete'), v_fn || ' is closed to signed-in users');
  end loop;

  delete from sync.scopes where owner_id like 'test-%';
  delete from sync.profiles where user_id like 'test-%';
  delete from sync.deleted_users where user_id like 'test-%' or user_id = v_gone;
  raise notice 'all sync tests passed';
end $$;
