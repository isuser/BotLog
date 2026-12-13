import { getDocRow, serializeDoc, updateDocVersioned } from "@/lib/api/docs";
import { ApiError, fromPostgrest } from "@/lib/api/errors";
import { json, route } from "@/lib/api/handler";

type Params = { id: string };

/** Restores an archived page, with the pages under it. Its parent must not be archived. */
export const POST = route<Params>(async ({ db, params }) => {
  const doc = await getDocRow(db, params.id);
  if (!doc.archived_at) return json({ data: serializeDoc(doc) });

  if (doc.parent_id) {
    const { data, error } = await db.from("doc").select("archived_at").eq("id", doc.parent_id).maybeSingle();
    if (error) throw fromPostgrest(error);
    if (data?.archived_at) {
      throw new ApiError("bad_request", "The parent page is archived. Restore the parent first.");
    }
  }
  return json({ data: serializeDoc(await updateDocVersioned(db, doc.id, doc.version, { archived_at: null })) });
});
