import { docHref } from "./docs";
import type { Doc, DocRevisionSummary } from "./types";

// A doc's history page (BOT-36): its revisions, newest first, and which one is picked.

/** A page's history in the app: `/projects/BOT/docs/getting-started/history`. */
export const docHistoryHref = (projectKey: string, slug: string) => `${docHref(projectKey, slug)}/history`;

/** The revisions API path for a doc id; under `/docs/` so doc changes refetch it. */
export const docRevisionsPath = (docId: string) => `/docs/${docId}/revisions`;

export type RevisionEntry = {
  revision: DocRevisionSummary;
  /** The newest revision: what the page holds now. */
  current: boolean;
  /** The page's first revision, when the whole history is loaded. */
  created: boolean;
  /** The title, when this revision changed it from the one before. */
  newTitle: string | null;
};

/**
 * The loaded revisions (newest first) for the list. `complete` says the oldest one is the
 * page's first; otherwise whether the oldest loaded one changed the title isn't known yet.
 */
export function revisionEntries(revisions: readonly DocRevisionSummary[], complete: boolean): RevisionEntry[] {
  return revisions.map((revision, i) => {
    const older = revisions[i + 1];
    return {
      revision,
      current: i === 0,
      created: !older && complete,
      newTitle: older && older.title !== revision.title ? revision.title : null,
    };
  });
}

/** The `?v=` version from the URL, or null when it isn't a positive whole number. */
export function parseVersionParam(value: string | null): number | null {
  if (!value || !/^\d{1,9}$/.test(value)) return null;
  const version = Number(value);
  return version > 0 ? version : null;
}

/**
 * Which revision to show: the one in the URL, else the one before the current one (the last
 * change is usually what you came for), else the only one.
 */
export function defaultRevision(revisions: readonly Pick<DocRevisionSummary, "version">[], fromUrl: number | null) {
  if (fromUrl !== null) return fromUrl;
  return (revisions[1] ?? revisions[0])?.version ?? null;
}

/** Whether a revision holds exactly what the page holds now, so restoring it changes nothing. */
export const matchesDoc = (revision: { title: string; body: string }, doc: Pick<Doc, "title" | "body">) =>
  revision.title === doc.title && revision.body === doc.body;
