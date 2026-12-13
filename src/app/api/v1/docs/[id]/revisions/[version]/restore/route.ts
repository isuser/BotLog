import { getRevisionRow } from "@/lib/api/doc-revisions";
import { assertDocNotArchived, docVersionConflict, getDocRow, serializeDoc, updateDocVersioned } from "@/lib/api/docs";
import { json, parseBody, parseWith, route } from "@/lib/api/handler";
import { docRevisionParam, restoreDocRevisionSchema } from "@/lib/api/schemas";

type Params = { id: string; version: string };

/**
 * Puts a revision's title and body back as the doc's, as a normal edit: `version` must be
 * the doc's current version (409 otherwise), and the restore becomes a new revision itself.
 * Archived docs have to be restored from the archive first.
 */
export const POST = route<Params>(async ({ db, request, params }) => {
  const revisionVersion = parseWith(docRevisionParam, params.version);
  const { version } = await parseBody(request, restoreDocRevisionSchema);
  const doc = await getDocRow(db, params.id);
  assertDocNotArchived(doc);
  if (doc.version !== version) throw docVersionConflict();
  const revision = await getRevisionRow(db, doc.id, revisionVersion);

  const updated = await updateDocVersioned(db, doc.id, version, { title: revision.title, body: revision.body });
  return json({ data: serializeDoc(updated) });
});
