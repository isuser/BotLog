import { generateKeyBetween } from "fractional-indexing";
import type { Db } from "./auth";
import { getDocRow } from "./docs";
import { ApiError, fromPostgrest } from "./errors";

// Placing docs in the page tree (BOT-42): positions among siblings and which pages a tree shows.

/** The most pages `GET /projects/:id/docs` returns; the tree comes whole, not in pages. */
export const MAX_TREE_DOCS = 1000;

/**
 * The key between two neighbours. With both given explicitly they must be in order; if they
 * aren't (or tie after concurrent inserts) and only one was asked for, it goes right after `above`.
 */
export function keyBetween(above: string | null, below: string | null, bothExplicit = false): string {
  if (above !== null && below !== null && above >= below) {
    if (bothExplicit) throw new ApiError("bad_request", "after_id must be above before_id.");
    return generateKeyBetween(above, null);
  }
  return generateKeyBetween(above, below);
}

/**
 * A position for a doc among the active pages under `parentId` (null: the top level).
 * `afterRef` is the page that should end up directly above it, `beforeRef` the one directly
 * below; with neither, it goes last. `excludeId` is the doc being moved.
 */
export async function docPositionFor(
  db: Db,
  projectId: string,
  parentId: string | null,
  { afterRef, beforeRef, excludeId }: { afterRef?: string; beforeRef?: string; excludeId?: string } = {},
): Promise<string> {
  const neighbor = async (ref: string, label: string) => {
    const doc = await getDocRow(db, ref);
    if (doc.project_id !== projectId || doc.parent_id !== parentId || doc.archived_at || doc.id === excludeId) {
      throw new ApiError("bad_request", `${label} must be another active page under the same parent.`);
    }
    return doc.position;
  };

  const adjacent = async (from: string | null, direction: "above" | "below") => {
    let query = db.from("doc").select("position").eq("project_id", projectId).is("archived_at", null);
    query = parentId === null ? query.is("parent_id", null) : query.eq("parent_id", parentId);
    if (excludeId) query = query.neq("id", excludeId);
    if (from !== null) query = direction === "below" ? query.gt("position", from) : query.lt("position", from);
    const { data, error } = await query
      .order("position", { ascending: direction === "below" })
      .limit(1)
      .maybeSingle();
    if (error) throw fromPostgrest(error);
    return data?.position ?? null;
  };

  if (afterRef && beforeRef) {
    const [above, below] = await Promise.all([neighbor(afterRef, "after_id"), neighbor(beforeRef, "before_id")]);
    return keyBetween(above, below, true);
  }
  if (afterRef) {
    const above = await neighbor(afterRef, "after_id");
    return keyBetween(above, await adjacent(above, "below"));
  }
  if (beforeRef) {
    const below = await neighbor(beforeRef, "before_id");
    return keyBetween(await adjacent(below, "above"), below);
  }
  // Last among its siblings.
  return keyBetween(await adjacent(null, "above"), null);
}

/**
 * The parent a doc goes under: another active page in the same project. Null is the top level.
 * The database checks this too (and that a move makes no cycle); this gives clearer errors.
 */
export async function resolveDocParent(
  db: Db,
  projectId: string,
  ref: string | null | undefined,
  docId?: string,
): Promise<string | null> {
  if (!ref) return null;
  const parent = await getDocRow(db, ref);
  if (parent.project_id !== projectId) throw new ApiError("bad_request", "parent_id must be a page in the same project.");
  if (parent.id === docId) throw new ApiError("bad_request", "A page can't move under itself.");
  if (parent.archived_at) throw new ApiError("bad_request", "The parent page is archived.");
  return parent.id;
}

/**
 * The pages a tree shows when archived ones are hidden: active pages with no archived page
 * above them (archiving a page hides its whole subtree). `archivedIds` are the project's
 * archived pages; a parent in neither list (past the tree's cap) counts as visible.
 */
export function visibleDocs<T extends { id: string; parent_id: string | null }>(
  active: T[],
  archivedIds: Iterable<string>,
): T[] {
  const archived = new Set(archivedIds);
  const parentOf = new Map(active.map((doc) => [doc.id, doc.parent_id]));
  const hidden = new Map<string, boolean>();

  const isHidden = (id: string): boolean => {
    const known = hidden.get(id);
    if (known !== undefined) return known;
    // Mark first so a malformed cycle can't recurse forever.
    hidden.set(id, false);
    const parent = parentOf.get(id) ?? null;
    const result = parent !== null && (archived.has(parent) || (parentOf.has(parent) && isHidden(parent)));
    hidden.set(id, result);
    return result;
  };

  return active.filter((doc) => !isHidden(doc.id));
}
