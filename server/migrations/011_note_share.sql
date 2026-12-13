-- server/migrations/011_note_share.sql
-- A share of one note. A share is a scope; what it holds tells the app what it is: a task list has a `tasklist` doc, a note has one doc
-- of the new kind `meta` (`{"v":1,"type":"note","note":"<id>"}`, plus the folder id the owner had the note in, for their other devices),
-- and a folder has neither. Depends on 001 to 010.
--
-- Two places list the kinds a doc may have: the column's check (001) and `push` (last defined in 005, with the same list as 001 to 003).
-- Both get 'meta'. Nothing else changes: `pull` and `get_rev` do not look at the kind, and `list_deleted` and `activity` (010) list only
-- notes and task lists, so a sign never shows up in the Deleted or Activity tabs.
--
-- Order of release: this migration goes to the database BEFORE an app that shares notes is released. An app that has it, against a
-- database that has not, fails to make a note share with PT400 ("bad change") and leaves nothing behind. Older apps never send a `meta`
-- doc, and one that is a member of a note share (set up by hand as if it were a folder) would not understand the sign: the release notes
-- say to update every device.

alter table sync.docs drop constraint if exists docs_kind_check;
alter table sync.docs add constraint docs_kind_check check (kind in ('note', 'tasklist', 'taskindex', 'folders', 'meta'));

create or replace function public.push(p_scope uuid, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me        text := auth.user_id();
  v_n         bigint;
  v_owner     text;
  v_used      bigint;
  v_quota     bigint;
  v_window    timestamptz;
  v_count     integer;
  v_bytes     bigint;
  v_size      bigint;
  v_delta     bigint := 0;
  v_grow      bigint := 0;
  v_step      bigint;
  v_exempt    boolean;
  v_before    bigint;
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
    raise exception 'changes must be a list of at most 500, 16 MB in all' using errcode = 'PT400';
  end if;
  v_size := octet_length(p_changes::text);
  if v_size > 16000000 then
    raise exception 'changes must be a list of at most 500, 16 MB in all' using errcode = 'PT400';
  end if;
  if (select count(distinct c ->> 'id') from jsonb_array_elements(p_changes) c) <> jsonb_array_length(p_changes) then
    raise exception 'every change needs an id of its own' using errcode = 'PT400';
  end if;
  -- the lock makes pushes to one scope take turns, so the seq numbers have no gaps in order; then the owner's counters (always in this order)
  select seq, owner_id into v_n, v_owner from sync.scopes where id = p_scope for update;
  if not found then
    raise exception 'no such vault' using errcode = 'PT403';
  end if;
  select used_bytes, quota_bytes, push_window, push_count, push_bytes
    into v_used, v_quota, v_window, v_count, v_bytes from sync.profiles where user_id = v_owner for update;
  if v_window is null or v_window <= now() - interval '1 minute' then
    v_window := now();
    v_count := 0;
    v_bytes := 0;
  end if;
  if v_count >= 120 or v_bytes + v_size > 100000000 then
    raise exception 'too many changes just now, try again in a minute' using errcode = 'PT429';
  end if;
  for v_c in select * from jsonb_array_elements(p_changes) loop
    v_id := v_c ->> 'id';
    v_kind := v_c ->> 'kind';
    v_base := coalesce((v_c ->> 'base_rev')::integer, 0);
    v_payload := coalesce(v_c ->> 'payload', '');
    v_deleted := coalesce((v_c ->> 'deleted')::boolean, false);
    if v_id is null or v_id !~ '^[A-Za-z0-9_-]{1,64}$' or v_kind not in ('note', 'tasklist', 'taskindex', 'folders', 'meta')
       or octet_length(v_payload) > 6000000 then
      raise exception 'bad change' using errcode = 'PT400';
    end if;
    v_before := sync.doc_bytes(p_scope, v_id);
    v_exempt := false;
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
      -- the newest 30 revisions ...
      delete from sync.doc_revs where scope_id = p_scope and id = v_id and rev <= v_d.rev - 30;
      -- ... of which the newest 5 always stay and the older ones only while the revisions newer than them are at most 1 MB
      delete from sync.doc_revs r
        where r.scope_id = p_scope and r.id = v_id and r.rev < v_d.rev - 4
          and (select coalesce(sum(octet_length(x.payload)), 0) from sync.doc_revs x
                 where x.scope_id = r.scope_id and x.id = r.id and x.rev > r.rev) > 1048576;
      -- a delete keeps only the last live revision (to restore from the trash, and as the base for a clash with an edit)
      if v_deleted then
        delete from sync.doc_revs where scope_id = p_scope and id = v_id and rev < v_d.rev;
      end if;
      v_accepted := v_accepted || jsonb_build_object('id', v_id, 'rev', v_d.rev + 1, 'seq', v_n);
      v_exempt := v_deleted;
    else
      v_conflicts := v_conflicts || jsonb_build_object('id', v_id, 'rev', v_d.rev, 'seq', v_d.seq);
    end if;
    v_step := sync.doc_bytes(p_scope, v_id) - v_before;
    v_delta := v_delta + v_step;
    if not v_exempt then
      v_grow := v_grow + v_step;
    end if;
  end loop;
  -- A push that frees space is never refused, and neither is the delete of a doc: it keeps the last live text as a revision (for the
  -- Trash), which costs one row more, and an account at its limit must still be able to delete. Any other push that would take more
  -- than is left stores nothing (the exception undoes it all).
  if v_grow > 0 and v_used + v_delta > v_quota then
    raise exception 'storage limit reached' using errcode = 'PT413';
  end if;
  update sync.profiles
    set used_bytes = greatest(v_used + v_delta, 0), push_window = v_window, push_count = v_count + 1, push_bytes = v_bytes + v_size
    where user_id = v_owner;
  update sync.scopes set seq = v_n where id = p_scope;
  return jsonb_build_object('accepted', v_accepted, 'conflicts', v_conflicts, 'head', v_n);
end $$;
