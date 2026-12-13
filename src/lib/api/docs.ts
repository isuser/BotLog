import type { Database } from "@/lib/supabase/database.types";
import type { Db } from "./auth";
import { ambiguous, ApiError, fromPostgrest, notFound } from "./errors";
import { fullForm, isUuid } from "./ids";

// Shared by the docs routes (BOT-42), search/revisions/attachments (BOT-41) and MCP (BOT-40).

const PERSON = "id, name, email";
const AGENT = "id, name, avatar, owner:profile!agent_owner_user_id_fkey(id, name)";

/** Everything but the body and search vector, for trees and lists. */
export const DOC_SUMMARY_SELECT = `
  id, project_id, parent_id, title, slug, position, version, archived_at, created_at, updated_at,
  project:project!inner(key, workspace:workspace!inner(handle)),
  created_by_user:profile!doc_created_by_user_id_fkey(${PERSON}),
  created_by_agent:agent!doc_created_by_agent_id_fkey(${AGENT}),
  updated_by_user:profile!doc_updated_by_user_id_fkey(${PERSON}),
  updated_by_agent:agent!doc_updated_by_agent_id_fkey(${AGENT})
`;

/** A single doc, with its body. Never select `search`: it's big and only for filtering. */
export const DOC_SELECT = `body, ${DOC_SUMMARY_SELECT}`;

type Person = { id: string; name: string; email: string };
type Agent = { id: string; name: string; avatar: string | null; owner: { id: string; name: string } | null };

export type DocSummaryRow = Pick<
  Database["public"]["Tables"]["doc"]["Row"],
  "id" | "project_id" | "parent_id" | "title" | "slug" | "position" | "version" | "archived_at" | "created_at" | "updated_at"
> & {
  project: { key: string; workspace: { handle: string } };
  created_by_user: Person | null;
  created_by_agent: Agent | null;
  updated_by_user: Person | null;
  updated_by_agent: Agent | null;
};

export type DocRow = DocSummaryRow & { body: string };

const actor = (user: Person | null, agent: Agent | null) =>
  user ? { type: "user" as const, ...user } : agent ? { type: "agent" as const, ...agent } : null;

/** A doc reference: `KEY:slug`, always unambiguous as `handle/KEY:slug`. */
export const docRef = (key: string, slug: string) => `${key}:${slug}`;

/** A doc without its body (trees, lists, search results). */
export function serializeDocSummary(row: DocSummaryRow) {
  const ref = docRef(row.project.key, row.slug);
  return {
    id: row.id,
    /** `BOT:getting-started`; accepted anywhere a doc ID is. */
    ref,
    /** Always unambiguous (`ana/BOT:getting-started`). */
    full_ref: fullForm(row.project.workspace.handle, ref),
    project_id: row.project_id,
    project_key: row.project.key,
    parent_id: row.parent_id,
    title: row.title,
    slug: row.slug,
    position: row.position,
    version: row.version,
    created_by: actor(row.created_by_user, row.created_by_agent),
    updated_by: actor(row.updated_by_user, row.updated_by_agent),
    archived_at: row.archived_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function serializeDoc(row: DocRow) {
  return { ...serializeDocSummary(row), body: row.body };
}

const HANDLE = "(?:([A-Za-z0-9-]{2,30})/)?";
const DOC_REF = new RegExp(`^${HANDLE}([A-Za-z][A-Za-z0-9]{1,3}):([a-z0-9]+(?:-[a-z0-9]+)*)$`);

export type ParsedDocRef = { id: string } | { key: string; slug: string; handle?: string };

/** A doc id: a UUID or `KEY:slug` / `handle/KEY:slug` (key and handle case-insensitive). */
export function parseDocRef(ref: string): ParsedDocRef {
  const value = decodeURIComponent(ref).trim();
  if (isUuid(value)) return { id: value.toLowerCase() };
  const match = DOC_REF.exec(value);
  if (match) {
    return { key: match[2].toUpperCase(), slug: match[3], ...(match[1] ? { handle: match[1].toLowerCase() } : {}) };
  }
  throw new ApiError("bad_request", `"${value}" is not a doc ID. Use a UUID or a reference like BOT:getting-started.`);
}

/**
 * A doc the caller can see (archived ones included), by UUID or `KEY:slug`. A bare key can
 * match projects in several workspaces: then it's an `ambiguous` error listing the full forms.
 */
export async function getDocRow(db: Db, ref: string): Promise<DocRow> {
  const parsed = parseDocRef(ref);
  let query = db.from("doc").select(DOC_SELECT);
  if ("id" in parsed) query = query.eq("id", parsed.id);
  else {
    query = query.eq("project.key", parsed.key).eq("slug", parsed.slug);
    if (parsed.handle) query = query.eq("project.workspace.handle", parsed.handle);
  }
  const { data, error } = await query.limit(10);
  if (error) throw fromPostgrest(error);
  const rows = (data ?? []) as unknown as DocRow[];
  if (rows.length === 0) throw notFound("Doc");
  if (rows.length > 1) {
    throw ambiguous(
      decodeURIComponent(ref).trim(),
      rows.map((r) => fullForm(r.project.workspace.handle, docRef(r.project.key, r.slug))),
    );
  }
  return rows[0];
}

export function assertDocNotArchived(doc: Pick<DocRow, "archived_at">) {
  if (doc.archived_at) {
    throw new ApiError("archived", "This doc is archived. Restore it before changing it.");
  }
}

export const docVersionConflict = () =>
  new ApiError(
    "conflict",
    "This doc was changed since you read it. Re-read the doc and retry with its current version.",
  );

/**
 * Writes `changes` to a doc only if it still has `version` (the trigger bumps it), returning
 * the updated doc. No row back means it changed (409) or is gone (404).
 */
export async function updateDocVersioned(
  db: Db,
  id: string,
  version: number,
  changes: Database["public"]["Tables"]["doc"]["Update"],
): Promise<DocRow> {
  const { data, error } = await db
    .from("doc")
    .update(changes)
    .eq("id", id)
    .eq("version", version)
    .select(DOC_SELECT)
    .maybeSingle();
  if (error) throw fromPostgrest(error);
  if (!data) {
    await getDocRow(db, id); // 404 if it's gone
    throw docVersionConflict();
  }
  return data as unknown as DocRow;
}
