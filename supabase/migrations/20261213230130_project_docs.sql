-- Project docs: Markdown pages in a tree, per project, written by people and agents.
--
-- The Markdown lives in doc.body (Postgres, not Storage), so docs get the same RLS, version
-- checks, activity log and archiving as tasks. Images reuse the attachment table and bucket.
--
-- - Pages form a tree through parent_id (always in the same project, never a cycle), ordered
--   inside each parent by a fractional `position`, like tasks in a column.
-- - Writes send the version they read: the API updates with .eq("version", v) and this
--   trigger bumps it, so a stale write changes no row (409).
-- - Every write that changes the title or body keeps a snapshot in doc_revision, so people
--   can see what changed (and whether a person or an agent changed it) and restore it.
-- - Authors (created_by_*, updated_by_*) come from the request's identity, never the client.
-- - Archive, don't delete: clients can't delete docs; they go with their project.
-- - The activity log gets created/updated/moved/archived/restored entries. Bodies are kept
--   out of it (they're in doc_revision); a body change is logged as its versions.

-- ---------------------------------------------------------------------------
-- Docs
-- ---------------------------------------------------------------------------

create table public.doc (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  -- Null for a top-level page.
  parent_id uuid,
  title text not null check (char_length(title) between 1 and 500),
  -- URL name, unique in the project and file-friendly (a later export can use it as is).
  -- Generated from the title when the client doesn't send one.
  slug text not null check (char_length(slug) <= 100 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- 500k characters keeps the search vector below Postgres's 1 MB tsvector limit.
  body text not null default '' check (char_length(body) <= 500000),
  -- Fractional index (base62) for order among siblings. "C" collation keeps byte order.
  position text collate "C" not null check (position ~ '^[0-9A-Za-z]+$'),
  -- Goes up on every change; updates must match the version they read (409 otherwise).
  version integer not null default 1,
  created_by_user_id uuid references public.profile (id) on delete set null,
  created_by_agent_id uuid references public.agent (id) on delete set null,
  updated_by_user_id uuid references public.profile (id) on delete set null,
  updated_by_agent_id uuid references public.agent (id) on delete set null,
  archived_at timestamptz,
  -- 'simple' (no stemming) because docs can be in any language.
  search tsvector generated always as (
    setweight(to_tsvector('simple'::regconfig, title), 'A')
    || setweight(to_tsvector('simple'::regconfig, body), 'B')
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, slug),
  unique (id, project_id),
  -- A parent is always in the same project. Docs are only deleted with their project.
  foreign key (parent_id, project_id) references public.doc (id, project_id) on delete cascade,
  constraint doc_not_own_parent check (parent_id is distinct from id),
  constraint doc_single_creator check (num_nonnulls(created_by_user_id, created_by_agent_id) <= 1),
  constraint doc_single_updater check (num_nonnulls(updated_by_user_id, updated_by_agent_id) <= 1)
);

create index doc_tree_idx on public.doc (project_id, parent_id, position) where archived_at is null;
create index doc_parent_id_idx on public.doc (parent_id);
create index doc_search_idx on public.doc using gin (search);

-- A slug from a title: lowercase ASCII words joined by dashes, at most 80 characters so a
-- "-2" suffix still fits. Titles with no usable characters get "page".
create function private.slugify(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    nullif(
      trim(both '-' from left(trim(both '-' from regexp_replace(lower(p_text), '[^a-z0-9]+', '-', 'g')), 80)),
      ''
    ),
    'page'
  )
$$;

-- The request's identity, as (user_id, agent_id). An agent's request has only agent_id.
create function private.doc_set_author(p_doc public.doc, p_created boolean)
returns public.doc
language plpgsql
stable
set search_path = ''
as $$
declare
  v_agent_id uuid := private.current_agent_id();
  v_user_id uuid := case when v_agent_id is null then auth.uid() end;
begin
  if v_agent_id is not null or v_user_id is not null then
    p_doc.updated_by_agent_id := v_agent_id;
    p_doc.updated_by_user_id := v_user_id;
  end if;
  if p_created then
    p_doc.created_by_agent_id := p_doc.updated_by_agent_id;
    p_doc.created_by_user_id := p_doc.updated_by_user_id;
  end if;
  return p_doc;
end;
$$;

-- New pages can't go under an archived page.
create function private.doc_check_parent(p_doc public.doc)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_doc.parent_id is not null and exists (
    select 1 from public.doc where id = p_doc.parent_id and archived_at is not null
  ) then
    raise exception 'The parent page is archived.' using errcode = '22023';
  end if;
end;
$$;

create function private.doc_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_base text;
  v_n integer := 1;
begin
  new.version := 1;
  new.archived_at := null;
  new := private.doc_set_author(new, true);
  perform private.doc_check_parent(new);

  -- Without a slug, take the title's and add -2, -3… until it's free. A concurrent insert
  -- can still take it first; the unique constraint then fails the insert (the API retries).
  if new.slug is null then
    v_base := private.slugify(new.title);
    new.slug := v_base;
    while exists (select 1 from public.doc where project_id = new.project_id and slug = new.slug) loop
      v_n := v_n + 1;
      new.slug := v_base || '-' || v_n;
    end loop;
  end if;
  return new;
end;
$$;

create trigger doc_before_insert
  before insert on public.doc
  for each row execute function private.doc_before_insert();

create function private.doc_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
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

create trigger doc_before_update
  before update on public.doc
  for each row execute function private.doc_before_update();

create trigger set_updated_at before update on public.doc
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Revisions
-- ---------------------------------------------------------------------------

-- The title and body after each write that changed them (the first one included), with who
-- made it. Edits by the same person or agent within 5 minutes of their last revision update
-- that revision instead of adding one, so autosaves and an agent's run of small patches don't
-- pile up copies. Written only by the trigger below; read-only for clients.
create table public.doc_revision (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null,
  project_id uuid not null,
  -- The doc's version this snapshot is of.
  version integer not null,
  title text not null,
  body text not null,
  author_user_id uuid references public.profile (id) on delete set null,
  author_agent_id uuid references public.agent (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (doc_id, version),
  foreign key (doc_id, project_id) references public.doc (id, project_id) on delete cascade
);

create index doc_revision_project_id_idx on public.doc_revision (project_id);

create function private.doc_write_revision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.title is not distinct from old.title and new.body is not distinct from old.body then
    return null;
  end if;

  if tg_op = 'UPDATE' then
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

create trigger doc_write_revision
  after insert or update on public.doc
  for each row execute function private.doc_write_revision();

-- ---------------------------------------------------------------------------
-- Activity log
-- ---------------------------------------------------------------------------

alter table public.activity_log drop constraint activity_log_entity_type_check;
alter table public.activity_log add constraint activity_log_entity_type_check
  check (entity_type in ('project', 'epic', 'task', 'label', 'board_column', 'doc'));

-- created: title, slug and parent. Updates: changed fields as { from, to }, with the body as
-- the versions it went between (the text is in doc_revision). A change of parent is a move;
-- reordering among siblings isn't logged, like reordering tasks inside a column.
create function private.log_doc()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_skip text[] := private.activity_noise_fields() || array[
    'body', 'search', 'created_by_user_id', 'created_by_agent_id',
    'updated_by_user_id', 'updated_by_agent_id'
  ];
  v_changes jsonb;
  v_fields text[];
  v_action text;
begin
  if tg_op = 'INSERT' then
    perform private.write_activity(
      new.project_id, 'doc', new.id, 'created',
      jsonb_build_object('title', new.title, 'slug', new.slug, 'parent_id', new.parent_id)
    );
    return null;
  end if;

  select
    coalesce(jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)), '{}'),
    coalesce(array_agg(n.key), '{}')
  into v_changes, v_fields
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o using (key)
  where n.value is distinct from o.value
    and not (n.key = any (v_skip));

  if new.body is distinct from old.body then
    v_changes := v_changes || jsonb_build_object('body', jsonb_build_object('from_version', old.version, 'to_version', new.version));
    v_fields := array_append(v_fields, 'body');
  end if;

  if v_fields = '{}' or v_fields = array['position'] then
    return null;
  end if;

  if 'archived_at' = any (v_fields) then
    v_action := case when new.archived_at is null then 'restored' else 'archived' end;
  elsif v_fields <@ array['parent_id', 'position'] then
    v_action := 'moved';
  else
    v_action := 'updated';
  end if;

  perform private.write_activity(new.project_id, 'doc', new.id, v_action, v_changes);
  return null;
end;
$$;

create trigger log_activity after insert or update on public.doc
  for each row execute function private.log_doc();

-- ---------------------------------------------------------------------------
-- Images on docs
-- ---------------------------------------------------------------------------

-- An attachment now belongs to a task or a doc. Files stay at <project_id>/<attachment_id>,
-- so the Storage policies don't change.
alter table public.attachment alter column task_id drop not null;
alter table public.attachment add column doc_id uuid;
alter table public.attachment
  add constraint attachment_doc_fk foreign key (doc_id, project_id)
    references public.doc (id, project_id) on delete cascade,
  add constraint attachment_single_owner check (num_nonnulls(task_id, doc_id) = 1);

create index attachment_doc_id_idx on public.attachment (doc_id);

create or replace function private.attachment_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if num_nonnulls(new.task_id, new.doc_id) <> 1 then
    raise exception 'attachment belongs to exactly one task or doc' using errcode = '23514';
  end if;

  new.project_id := null;
  if new.task_id is not null then
    select project_id into new.project_id from public.task where id = new.task_id;
    if new.project_id is null then
      raise exception 'task not found' using errcode = '23503';
    end if;
  else
    select project_id into new.project_id from public.doc where id = new.doc_id;
    if new.project_id is null then
      raise exception 'doc not found' using errcode = '23503';
    end if;
  end if;

  if private.current_agent_id() is not null then
    new.uploader_agent_id := private.current_agent_id();
    new.uploader_user_id := null;
  elsif auth.uid() is not null then
    new.uploader_user_id := auth.uid();
    new.uploader_agent_id := null;
  end if;

  if num_nonnulls(new.uploader_user_id, new.uploader_agent_id) <> 1 then
    raise exception 'attachment needs exactly one uploader' using errcode = '23514';
  end if;
  return new;
end;
$$;

grant insert (doc_id) on public.attachment to authenticated;

-- Doc bodies and recent revisions now count as links too, but only for images of the same
-- project, so pasting another project's image link into a doc can't keep it forever.
-- Revisions count for 30 days, so restoring a recent one brings its images back, while an
-- image removed from a doc (a screenshot with a secret in it, say) is still cleaned up. An
-- older revision restored later can show a broken image.
create or replace function public.attachment_orphans(max_rows integer default 1000)
returns table (attachment_id uuid, path text)
language sql
stable
set search_path = ''
as $$
  with linked as (
    select lower((regexp_matches(t.description, '/api/v1/attachments/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'gi'))[1]) as id
    from public.task t
    union
    select lower((regexp_matches(c.body, '/api/v1/attachments/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'gi'))[1])
    from public.comment c
    union
    -- Images belong to a task or doc, but their links can be pasted into any Markdown.
    select lower((regexp_matches(e.description, '/api/v1/attachments/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'gi'))[1])
    from public.epic e
    union
    select lower((regexp_matches(p.description, '/api/v1/attachments/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'gi'))[1])
    from public.project p
  ),
  doc_linked as (
    select lower((regexp_matches(d.body, '/api/v1/attachments/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'gi'))[1]) as id,
      d.project_id
    from public.doc d
    union
    select lower((regexp_matches(r.body, '/api/v1/attachments/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'gi'))[1]),
      r.project_id
    from public.doc_revision r
    where r.created_at > now() - interval '30 days'
  )
  (
    select a.id, a.project_id::text || '/' || a.id::text
    from public.attachment a
    where a.created_at < now() - interval '1 day'
      and a.id::text not in (select id from linked)
      and not exists (select 1 from doc_linked l where l.id = a.id::text and l.project_id = a.project_id)
    union all
    select null, o.name
    from storage.objects o
    where o.bucket_id = 'attachments'
      and o.created_at < now() - interval '1 day'
      and not exists (
        select 1 from public.attachment a where a.project_id::text || '/' || a.id::text = o.name
      )
  )
  limit max_rows
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

revoke all on function
  private.slugify(text),
  private.doc_set_author(public.doc, boolean),
  private.doc_check_parent(public.doc),
  private.doc_before_insert(),
  private.doc_before_update(),
  private.doc_write_revision(),
  private.log_doc()
from public;

-- Triggers run as the caller (except the security definer ones), so the caller needs these.
grant execute on function
  private.slugify(text),
  private.doc_set_author(public.doc, boolean),
  private.doc_check_parent(public.doc)
to authenticated, service_role;

-- No delete: docs are archived. Server-set columns (ids, version, authors, search,
-- timestamps) aren't granted.
grant select,
  insert (project_id, parent_id, title, slug, body, position),
  update (parent_id, title, slug, body, position, archived_at)
  on public.doc to authenticated;

grant select on public.doc_revision to authenticated;

alter table public.doc enable row level security;
alter table public.doc_revision enable row level security;

-- Same as tasks: every member of the project, and their agents.
create policy doc_select on public.doc
  for select to authenticated
  using (project_id in (select private.accessible_project_ids()));

create policy doc_insert on public.doc
  for insert to authenticated
  with check (project_id in (select private.accessible_project_ids()));

create policy doc_update on public.doc
  for update to authenticated
  using (project_id in (select private.accessible_project_ids()))
  with check (project_id in (select private.accessible_project_ids()));

create policy doc_revision_select on public.doc_revision
  for select to authenticated
  using (project_id in (select private.accessible_project_ids()));
