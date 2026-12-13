import { assertDocNotArchived, docVersionConflict, getDocRow, serializeDoc, updateDocVersioned } from "@/lib/api/docs";
import { json, parseBody, route } from "@/lib/api/handler";
import { updateDocSchema } from "@/lib/api/schemas";

type Params = { id: string };

/** A page with its body, by UUID or `KEY:slug` (`handle/KEY:slug`). Archived pages included. */
export const GET = route<Params>(async ({ db, params }) => {
  return json({ data: serializeDoc(await getDocRow(db, params.id)) });
});

/**
 * Edits the title, body and/or slug. `version` must match the page's current version, or the
 * answer is 409. Archived pages can't be edited.
 */
export const PATCH = route<Params>(async ({ db, request, params }) => {
  const { version, ...changes } = await parseBody(request, updateDocSchema);
  const doc = await getDocRow(db, params.id);
  assertDocNotArchived(doc);
  if (doc.version !== version) throw docVersionConflict();
  return json({ data: serializeDoc(await updateDocVersioned(db, doc.id, version, changes)) });
});

/**
 * Archives the page. It stays readable by ID and can be restored; the pages under it are
 * left as they are, but trees hide them while it's archived.
 */
export const DELETE = route<Params>(async ({ db, params }) => {
  const doc = await getDocRow(db, params.id);
  if (doc.archived_at) return json({ data: serializeDoc(doc) });
  return json({
    data: serializeDoc(await updateDocVersioned(db, doc.id, doc.version, { archived_at: new Date().toISOString() })),
  });
});
