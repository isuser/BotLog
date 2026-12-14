import { segmentLabel, toSegment } from "./refs";
import type { DocSummary } from "./types";

// Docs logic that isn't React: the page tree, breadcrumbs, URLs and which SWR keys hold docs.

export type DocNode = DocSummary & { children: DocNode[] };

/**
 * The flat list from `GET /projects/:key/docs` as a tree, siblings in position order. A page
 * whose parent isn't in the list (it's hidden or past the cap) shows at the top level.
 */
export function buildDocTree(docs: readonly DocSummary[]): DocNode[] {
  const nodes = new Map(docs.map((doc) => [doc.id, { ...doc, children: [] as DocNode[] }]));
  const roots: DocNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parent_id ? nodes.get(node.parent_id) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  const byPosition = (a: DocNode, b: DocNode) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1);
  const sort = (list: DocNode[]) => {
    list.sort(byPosition);
    for (const node of list) sort(node.children);
  };
  sort(roots);
  return roots;
}

/** The pages above `id`, top level first (not including it). Stops on a loop. */
export function docAncestors(docs: readonly DocSummary[], id: string): DocSummary[] {
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const chain: DocSummary[] = [];
  const seen = new Set([id]);
  let parentId = byId.get(id)?.parent_id ?? null;
  while (parentId && !seen.has(parentId)) {
    const parent = byId.get(parentId);
    if (!parent) break;
    chain.unshift(parent);
    seen.add(parentId);
    parentId = parent.parent_id;
  }
  return chain;
}

/** A doc's page in the app, under the project's URL segment: `/projects/BOT/docs/getting-started`. */
export const docHref = (projectKey: string, slug: string) => `/projects/${projectKey}/docs/${slug}`;

/**
 * A doc's API path from the project's URL segment and its slug: `/docs/BOT%3Agetting-started`,
 * or `/docs/ana%2FBOT%3Aapi` for a full-form project segment.
 */
export const docApiPath = (projectKey: string, slug: string) => `/docs/${toSegment(`${segmentLabel(projectKey)}:${slug}`)}`;

/** Whether an SWR key holds docs (a tree, search results or a doc), which only doc changes affect. */
export const isDocKey = (key: string) => key.startsWith("/docs/") || /^\/projects\/[^/]+\/docs(?:[/?]|$)/.test(key);

/** Page ids that are open in the tree, remembered per project in this browser. */
export const openDocsStorageKey = (projectKey: string) => `botlog:docs-open:${segmentLabel(projectKey)}`;

export function readOpenDocs(projectKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(openDocsStorageKey(projectKey));
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function writeOpenDocs(projectKey: string, ids: ReadonlySet<string>) {
  try {
    localStorage.setItem(openDocsStorageKey(projectKey), JSON.stringify([...ids]));
  } catch {
    // Storage can be full or blocked; the tree then just doesn't remember.
  }
}

/** Splits a search snippet into plain and highlighted parts from the API's [start, end] offsets. */
export function highlightParts(text: string, highlights: readonly (readonly [number, number])[]) {
  const parts: { text: string; match: boolean }[] = [];
  let at = 0;
  for (const [start, end] of [...highlights].sort((a, b) => a[0] - b[0])) {
    if (start < at || end <= start || end > text.length) continue;
    if (start > at) parts.push({ text: text.slice(at, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}

/** The tree in reading order with each page's depth: for lists like "Move to". */
export function flattenDocTree(roots: readonly DocNode[], depth = 0): { doc: DocNode; depth: number }[] {
  return roots.flatMap((doc) => [{ doc, depth }, ...flattenDocTree(doc.children, depth + 1)]);
}

/** Where a page can move: every page except itself and the pages under it, in tree order. */
export function moveTargets(docs: readonly DocSummary[], id: string) {
  const blocked = new Set([id]);
  // Parents come before children in tree order, so one pass finds every descendant.
  const all = flattenDocTree(buildDocTree(docs));
  for (const { doc } of all) if (doc.parent_id && blocked.has(doc.parent_id)) blocked.add(doc.id);
  return all.filter(({ doc }) => !blocked.has(doc.id));
}
