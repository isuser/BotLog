-- Deleting a person or an agent who wrote docs failed: the foreign keys on the doc's author
-- columns (on delete set null) update the doc, and doc_before_update rejected any change to
-- the creator ("A doc's creator can't be changed"). It also stamped the deleting request as the
-- editor and bumped the version.
--
-- Now an update made by those foreign keys, whose only change is author columns going to
-- null, passes through: no version bump and no new editor, so no revision or activity either.
-- (`updated_at` still moves, from set_updated_at.) Only a foreign key action runs nested
-- (pg_trigger_depth() > 1), so a direct update, even with the service role, still can't
-- clear a creator; clients have no grant on the author columns at all. `search` is left out
-- of the comparison: generated columns aren't computed yet in a before trigger.

create or replace function private.doc_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- An author was deleted (on delete set null): keep everything else as it was.
  if pg_trigger_depth() > 1
    and (to_jsonb(new) - array['created_by_user_id', 'created_by_agent_id', 'updated_by_user_id', 'updated_by_agent_id', 'search'])
      = (to_jsonb(old) - array['created_by_user_id', 'created_by_agent_id', 'updated_by_user_id', 'updated_by_agent_id', 'search'])
    and (new.created_by_user_id is null or new.created_by_user_id = old.created_by_user_id)
    and (new.created_by_agent_id is null or new.created_by_agent_id = old.created_by_agent_id)
    and (new.updated_by_user_id is null or new.updated_by_user_id = old.updated_by_user_id)
    and (new.updated_by_agent_id is null or new.updated_by_agent_id = old.updated_by_agent_id)
  then
    return new;
  end if;

  if new.project_id is distinct from old.project_id then
    raise exception 'Docs can''t move between projects.' using errcode = '22023';
  end if;
  if new.created_by_user_id is distinct from old.created_by_user_id
    or new.created_by_agent_id is distinct from old.created_by_agent_id then
    raise exception 'A doc''s creator can''t be changed.' using errcode = '22023';
  end if;

  if new.parent_id is distinct from old.parent_id then
    -- Moves in a project take turns, so two concurrent moves (A under B, B under A) can't
    -- both pass the check below against the old tree.
    perform pg_advisory_xact_lock(hashtextextended('doc_tree:' || new.project_id::text, 0));
    perform private.doc_check_parent(new);
    -- The new parent can't be this page or one of its descendants.
    if new.parent_id is not null and exists (
      with recursive ancestors(id, parent_id) as (
        select d.id, d.parent_id from public.doc d where d.id = new.parent_id
        union
        select d.id, d.parent_id from public.doc d join ancestors a on d.id = a.parent_id
      )
      select 1 from ancestors where id = new.id
    ) then
      raise exception 'A page can''t move under itself.' using errcode = '22023';
    end if;
  end if;

  new.version := old.version + 1;
  new := private.doc_set_author(new, false);
  return new;
end;
$$;
