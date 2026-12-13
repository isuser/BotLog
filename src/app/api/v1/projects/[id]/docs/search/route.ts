import { hiddenDocIds, rankDocs, SEARCH_SCAN_LIMIT, searchTerms, snippet } from "@/lib/api/doc-search";
import { DOC_SELECT, serializeDocSummary, type DocRow } from "@/lib/api/docs";
import { ApiError, fromPostgrest } from "@/lib/api/errors";
import { json, parseWith, route } from "@/lib/api/handler";
import { decodeCursor, encodeCursor, parseLimit } from "@/lib/api/pagination";
import { resolveProjectId } from "@/lib/api/projects";
import { docSearchQuery } from "@/lib/api/schemas";

type Params = { id: string };

/**
 * Full-text search over a project's docs (title and body), in web search syntax. Archived
 * docs, and pages under an archived one, are left out. Results are doc summaries, best match
 * first (title matches before body-only ones), each with a plain-text `snippet` and the
 * `highlights` (offsets) of the matched words in it. Pages with `?cursor=`.
 */
export const GET = route<Params>(async ({ db, url, params }) => {
  const { q } = parseWith(docSearchQuery, { q: url.searchParams.get("q") ?? "" });
  const limit = parseLimit(url.searchParams);
  const cursor = decodeCursor(url.searchParams, 1);
  const offset = cursor ? Number(cursor[0]) : 0;
  if (!Number.isInteger(offset) || offset < 0) throw new ApiError("bad_request", "Invalid cursor.");
  const projectId = await resolveProjectId(db, params.id);

  const [matches, tree] = await Promise.all([
    db
      .from("doc")
      .select(DOC_SELECT)
      .eq("project_id", projectId)
      .is("archived_at", null)
      .textSearch("search", q, { type: "websearch", config: "simple" })
      .order("updated_at", { ascending: false })
      .order("id")
      .limit(SEARCH_SCAN_LIMIT),
    // Only needed to hide pages under an archived one; no bodies.
    db.from("doc").select("id, parent_id, archived_at").eq("project_id", projectId).limit(10_000),
  ]);
  if (matches.error) throw fromPostgrest(matches.error);
  if (tree.error) throw fromPostgrest(tree.error);

  const hidden = hiddenDocIds(tree.data);
  const rows = (matches.data as unknown as DocRow[]).filter((row) => !hidden.has(row.id));
  const terms = searchTerms(q);
  const ranked = rankDocs(rows, terms);
  const pageRows = ranked.slice(offset, offset + limit);

  return json({
    data: pageRows.map((row) => {
      const { text, highlights } = snippet(row.body, terms);
      return { ...serializeDocSummary(row), snippet: text, highlights };
    }),
    next_cursor: offset + limit < ranked.length ? encodeCursor([offset + limit]) : null,
  });
});
