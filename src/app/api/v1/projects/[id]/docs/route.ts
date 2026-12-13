import { docPositionFor, MAX_TREE_DOCS, resolveDocParent, visibleDocs } from "@/lib/api/doc-tree";
import { DOC_SELECT, DOC_SUMMARY_SELECT, serializeDoc, serializeDocSummary, type DocRow, type DocSummaryRow } from "@/lib/api/docs";
import { fromPostgrest } from "@/lib/api/errors";
import { json, parseBody, parseWith, route } from "@/lib/api/handler";
import { resolveProjectId } from "@/lib/api/projects";
import { createDocSchema, docListFilters } from "@/lib/api/schemas";
import type { Database } from "@/lib/supabase/database.types";

type Params = { id: string };

/**
 * The project's page tree as one flat list of summaries (no bodies), ordered by parent, then
 * by position among siblings. Not paged: it comes whole, up to MAX_TREE_DOCS pages, and
 * `truncated` says if there were more. Archived pages, and everything under them, are left
 * out unless `?archived=true` (which returns every page, archived or not).
 */
export const GET = route<Params>(async ({ db, url, params }) => {
  const { archived } = parseWith(docListFilters, Object.fromEntries(url.searchParams));
  const projectId = await resolveProjectId(db, params.id);
  const withArchived = archived === "true";

  let query = db.from("doc").select(DOC_SUMMARY_SELECT).eq("project_id", projectId);
  if (!withArchived) query = query.is("archived_at", null);
  const [rows, archivedIds] = await Promise.all([
    query
      .order("parent_id", { ascending: true, nullsFirst: true })
      .order("position")
      .order("id")
      .limit(MAX_TREE_DOCS + 1),
    withArchived
      ? Promise.resolve({ data: [], error: null })
      : db.from("doc").select("id").eq("project_id", projectId).not("archived_at", "is", null),
  ]);
  if (rows.error) throw fromPostgrest(rows.error);
  if (archivedIds.error) throw fromPostgrest(archivedIds.error);

  const all = (rows.data ?? []) as unknown as DocSummaryRow[];
  const truncated = all.length > MAX_TREE_DOCS;
  const page = all.slice(0, MAX_TREE_DOCS);
  const docs = withArchived ? page : visibleDocs(page, (archivedIds.data ?? []).map((d) => d.id));
  return json({ data: docs.map(serializeDocSummary), truncated });
});

/**
 * Creates a page, under `parent_id` or at the top level, last among its siblings unless
 * `after_id`/`before_id` place it. Without a slug, the database makes one from the title.
 */
export const POST = route<Params>(async ({ db, request, params }) => {
  const { parent_id, after_id, before_id, ...fields } = await parseBody(request, createDocSchema);
  const projectId = await resolveProjectId(db, params.id);
  const parentId = await resolveDocParent(db, projectId, parent_id);

  // version, authors and (when left out) the slug are set by database triggers.
  const insert = async () =>
    db
      .from("doc")
      .insert({
        ...fields,
        project_id: projectId,
        parent_id: parentId,
        position: await docPositionFor(db, projectId, parentId, { afterRef: after_id, beforeRef: before_id }),
      } as Database["public"]["Tables"]["doc"]["Insert"])
      .select(DOC_SELECT)
      .single();

  let { data, error } = await insert();
  // A concurrent insert can take the generated slug between the trigger's check and the
  // insert. A chosen slug that's taken is the caller's to change (409).
  if (error?.code === "23505" && fields.slug === undefined && error.message.includes("doc_project_id_slug_key")) {
    ({ data, error } = await insert());
  }
  if (error) throw fromPostgrest(error);
  return json({ data: serializeDoc(data as unknown as DocRow) }, 201);
});
