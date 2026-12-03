-- server/migrations/006_list_revs.sql
-- Version history (plan 05, C3): the list of the versions the server keeps of one note, so the app can offer them (the text of one comes
-- from `get_rev`, which exists). Newest first; the first is the current one (`current` is true), the rest are the kept old revisions (see
-- 002: the newest 30, at least 5). `updated_by` is the local part of the email of whoever pushed it, `size` the bytes of its payload.
-- A deleted note has no current revision, so only its kept old one is listed. Members only, like every function.

create function public.list_revs(p_scope uuid, p_id text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sync.require_member(p_scope, auth.user_id());
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'rev', r.rev,
             'updated_at', r.updated_at,
             'updated_by', split_part(coalesce(p.email, ''), '@', 1),
             'size', octet_length(r.payload),
             'current', r.is_current) order by r.rev desc)
      from (select d.rev, d.updated_at, d.updated_by, d.payload, true as is_current
              from sync.docs d where d.scope_id = p_scope and d.id = p_id and not d.deleted
            union all
            select v.rev, v.updated_at, v.updated_by, v.payload, false
              from sync.doc_revs v where v.scope_id = p_scope and v.id = p_id) r
      left join sync.profiles p on p.user_id = r.updated_by
  ), '[]'::jsonb);
end $$;

revoke all on function public.list_revs(uuid, text) from public;
grant execute on function public.list_revs(uuid, text) to authenticated;
