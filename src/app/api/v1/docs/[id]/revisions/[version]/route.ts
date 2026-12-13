import { getRevisionRow, serializeRevision } from "@/lib/api/doc-revisions";
import { getDocRow } from "@/lib/api/docs";
import { json, parseWith, route } from "@/lib/api/handler";
import { docRevisionParam } from "@/lib/api/schemas";

type Params = { id: string; version: string };

/** One revision of a doc, by the version it is a snapshot of, with its full body. */
export const GET = route<Params>(async ({ db, params }) => {
  const version = parseWith(docRevisionParam, params.version);
  const doc = await getDocRow(db, params.id);
  return json({ data: serializeRevision(await getRevisionRow(db, doc.id, version)) });
});
