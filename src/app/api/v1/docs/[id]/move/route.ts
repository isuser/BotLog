import { docPositionFor, resolveDocParent } from "@/lib/api/doc-tree";
import { assertDocNotArchived, docVersionConflict, getDocRow, serializeDoc, updateDocVersioned } from "@/lib/api/docs";
import { json, parseBody, route } from "@/lib/api/handler";
import { moveDocSchema } from "@/lib/api/schemas";

type Params = { id: string };

/**
 * Moves a page under another parent (`parent_id`, null for the top level; left out, it stays
 * under its parent) and places it among its siblings: below `after_id` and/or above
 * `before_id`, or last. A page can't move under itself or a page below it, nor under an
 * archived page (400).
 */
export const POST = route<Params>(async ({ db, request, params }) => {
  const { parent_id, after_id, before_id, version } = await parseBody(request, moveDocSchema);
  const doc = await getDocRow(db, params.id);
  assertDocNotArchived(doc);
  if (doc.version !== version) throw docVersionConflict();

  const parentId =
    parent_id === undefined ? doc.parent_id : await resolveDocParent(db, doc.project_id, parent_id, doc.id);
  const position = await docPositionFor(db, doc.project_id, parentId, {
    afterRef: after_id,
    beforeRef: before_id,
    excludeId: doc.id,
  });
  // The database rejects a parent below the page itself (a cycle) with a clear message.
  return json({ data: serializeDoc(await updateDocVersioned(db, doc.id, version, { parent_id: parentId, position })) });
});
