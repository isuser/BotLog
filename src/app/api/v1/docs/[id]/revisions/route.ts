import { REVISION_SUMMARY_SELECT, serializeRevisionSummary, type RevisionSummaryRow } from "@/lib/api/doc-revisions";
import { getDocRow } from "@/lib/api/docs";
import { fromPostgrest } from "@/lib/api/errors";
import { json, parseWith, route } from "@/lib/api/handler";
import { decodeCursor, page, parseLimit } from "@/lib/api/pagination";
import { docRevisionParam } from "@/lib/api/schemas";

type Params = { id: string };

/** A doc's revisions, newest first, without their bodies (get one by version for that). */
export const GET = route<Params>(async ({ db, url, params }) => {
  const limit = parseLimit(url.searchParams);
  const cursor = decodeCursor(url.searchParams, 1);
  const before = cursor ? parseWith(docRevisionParam, cursor[0]) : null;
  const doc = await getDocRow(db, params.id);

  let query = db.from("doc_revision").select(REVISION_SUMMARY_SELECT).eq("doc_id", doc.id);
  if (before !== null) query = query.lt("version", before);
  const { data, error } = await query.order("version", { ascending: false }).limit(limit + 1);
  if (error) throw fromPostgrest(error);

  const result = page(data as unknown as RevisionSummaryRow[], limit, (row) => [row.version]);
  return json({ data: result.data.map(serializeRevisionSummary), next_cursor: result.next_cursor });
});
