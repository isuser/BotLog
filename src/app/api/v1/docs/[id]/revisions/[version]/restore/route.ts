import { getRevisionRow } from "@/lib/api/doc-revisions";
import { assertDocNotArchived, docVersionConflict, getDocRow, serializeDoc } from "@/lib/api/docs";
import { fromPostgrest } from "@/lib/api/errors";
import { json, parseBody, parseWith, route } from "@/lib/api/handler";
import { docRevisionParam, restoreDocRevisionSchema } from "@/lib/api/schemas";

type Params = { id: string; version: string };

/**
 * Puts a revision's title and body back as the doc's: `version` must be the doc's current
 * version (409 otherwise). The restore always becomes a new revision of its own, even right
 * after the caller's own edit (`restore_doc_revision` keeps it from merging into that edit's
 * revision). Archived docs have to be restored from the archive first.
 */
export const POST = route<Params>(async ({ db, request, params }) => {
  const revisionVersion = parseWith(docRevisionParam, params.version);
  const { version } = await parseBody(request, restoreDocRevisionSchema);
  const doc = await getDocRow(db, params.id);
  assertDocNotArchived(doc);
  if (doc.version !== version) throw docVersionConflict();
  await getRevisionRow(db, doc.id, revisionVersion); // 404 if there's no such revision

  const { data: newVersion, error } = await db.rpc("restore_doc_revision", {
    p_doc_id: doc.id,
    p_revision: revisionVersion,
    p_version: version,
  });
  if (error) throw fromPostgrest(error);
  const updated = await getDocRow(db, doc.id); // 404 if it's gone
  if (!newVersion) throw docVersionConflict();
  return json({ data: serializeDoc(updated) });
});
