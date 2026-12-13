import type { Database } from "@/lib/supabase/database.types";
import type { Db } from "./auth";
import { fromPostgrest, notFound } from "./errors";

// Doc revisions (BOT-41): snapshots of a doc's title and body, written by a trigger.

const AUTHORS = `
  author_user:profile!doc_revision_author_user_id_fkey(id, name, email),
  author_agent:agent!doc_revision_author_agent_id_fkey(id, name, avatar, owner:profile!agent_owner_user_id_fkey(id, name))
`;

/** A revision without its body, for lists. */
export const REVISION_SUMMARY_SELECT = `id, doc_id, version, title, created_at, ${AUTHORS}`;
export const REVISION_SELECT = `body, ${REVISION_SUMMARY_SELECT}`;

export type RevisionSummaryRow = Pick<
  Database["public"]["Tables"]["doc_revision"]["Row"],
  "id" | "doc_id" | "version" | "title" | "created_at"
> & {
  author_user: { id: string; name: string; email: string } | null;
  author_agent: { id: string; name: string; avatar: string | null; owner: { id: string; name: string } | null } | null;
};

export type RevisionRow = RevisionSummaryRow & { body: string };

export function serializeRevisionSummary(row: RevisionSummaryRow) {
  return {
    id: row.id,
    doc_id: row.doc_id,
    /** The doc's version this is a snapshot of. */
    version: row.version,
    title: row.title,
    author: row.author_user
      ? { type: "user" as const, ...row.author_user }
      : row.author_agent
        ? { type: "agent" as const, ...row.author_agent }
        : null,
    created_at: row.created_at,
  };
}

export function serializeRevision(row: RevisionRow) {
  return { ...serializeRevisionSummary(row), body: row.body };
}

export async function getRevisionRow(db: Db, docId: string, version: number): Promise<RevisionRow> {
  const { data, error } = await db
    .from("doc_revision")
    .select(REVISION_SELECT)
    .eq("doc_id", docId)
    .eq("version", version)
    .maybeSingle();
  if (error) throw fromPostgrest(error);
  if (!data) throw notFound("Revision");
  return data as unknown as RevisionRow;
}
