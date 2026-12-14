-- Restoring a doc revision could drop the latest edit from the history (BOT-46).
--
-- doc_write_revision merges a write into the author's last revision when that one is less
-- than 5 minutes old, so autosaves don't pile up copies. A restore was a plain update of the
-- title and body, so restoring right after your own edit overwrote that edit's revision and
-- its text was gone from the history.
--
-- Now a restore goes through public.restore_doc_revision, which marks the transaction with a
-- transaction-local setting (botlog.doc_restore = the doc's id) around its update. The
-- revision trigger never merges a write to that doc while the mark is set: the restore always
-- starts a new revision and the one before it stays as it was. Plain edits merge as before.
--
-- Why this is safe:
-- - The function is security invoker: RLS, column grants and the version check apply to the
--   caller as for any update (agents included), and the author still comes from the request.
-- - The mark is set with set_config(..., true), so it ends with the transaction (each API
--   request is its own), and the function clears it right after its update anyway.
-- - The mark only names one doc and only stops merging. Even a client that could set it some
--   other way would only get an extra revision of its own write, nothing more.

create or replace function private.doc_write_revision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.title is not distinct from old.title and new.body is not distinct from old.body then
    return null;
  end if;

  -- A restore (restore_doc_revision) always starts a new revision.
  if tg_op = 'UPDATE' and coalesce(current_setting('botlog.doc_restore', true), '') <> new.id::text then
    update public.doc_revision r
    set version = new.version, title = new.title, body = new.body, created_at = now()
    where r.id = (
      select id from public.doc_revision where doc_id = new.id order by version desc limit 1
    )
      and r.author_user_id is not distinct from new.updated_by_user_id
      and r.author_agent_id is not distinct from new.updated_by_agent_id
      and num_nonnulls(new.updated_by_user_id, new.updated_by_agent_id) = 1
      and r.created_at > now() - interval '5 minutes';
    if found then
      return null;
    end if;
  end if;

  insert into public.doc_revision (doc_id, project_id, version, title, body, author_user_id, author_agent_id)
  values (new.id, new.project_id, new.version, new.title, new.body, new.updated_by_user_id, new.updated_by_agent_id);
  return null;
end;
$$;

-- Puts revision p_revision's title and body back as the doc's, if the doc still has version
-- p_version and isn't archived. Returns the doc's new version, or null when nothing was
-- written (stale version, archived, or the doc or revision isn't there or visible); the API
-- tells those apart before and after calling it.
create function public.restore_doc_revision(p_doc_id uuid, p_revision integer, p_version integer)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_title text;
  v_body text;
  v_version integer;
begin
  select r.title, r.body into v_title, v_body
  from public.doc_revision r
  where r.doc_id = p_doc_id and r.version = p_revision;
  if not found then
    return null;
  end if;

  perform set_config('botlog.doc_restore', p_doc_id::text, true);
  update public.doc
     set title = v_title, body = v_body
   where id = p_doc_id and version = p_version and archived_at is null
  returning version into v_version;
  perform set_config('botlog.doc_restore', '', true);

  return v_version;
end;
$$;

revoke all on function public.restore_doc_revision(uuid, integer, integer) from public, anon;
grant execute on function public.restore_doc_revision(uuid, integer, integer) to authenticated;
