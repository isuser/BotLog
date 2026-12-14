import { docHref } from "./docs";
import { clashingKeys, normalizeSegment, segmentLabel, toSegment } from "./refs";
import type { Project } from "./types";

/**
 * Task IDs (`BOT-42`, `ana/BOT-42`) and doc references (`BOT:getting-started`,
 * `ana/BOT:getting-started`) written as plain text in Markdown become links. Matching is
 * deliberately strict, since prose is full of things that look a little like references:
 *
 * - the key is 2–4 characters, uppercase (`BOT`, `AB12`), starting with a letter;
 * - a handle in front is a workspace handle (lowercase letters, digits and dashes);
 * - a doc slug is lowercase words joined by single dashes, like doc slugs are;
 * - the reference stands on its own: not glued to a word, path, URL, email or query
 *   (`XBOT-42`, `x.com/BOT-42`, `a@BOT-1`, `BOT-42a`, `BOT-42/x`, `BOT:setup.md`), though
 *   punctuation around it is fine (`(BOT-42).`, `BOT-42: broken`).
 *
 * Only references to projects the viewer sees are linked (see `resolveRefHref`); everything
 * else stays text. Text inside links, inline code and code blocks is never touched.
 */

export type TextRef =
  | { kind: "task"; key: string; number: number; handle?: string }
  | { kind: "doc"; key: string; slug: string; handle?: string };

export type RefMatch = { start: number; end: number; text: string; ref: TextRef };

const REF =
  /(?<![\w/@.:#&=?%+~$\\-])(?:([a-z0-9][a-z0-9-]{0,28}[a-z0-9])\/)?([A-Z][A-Z0-9]{1,3})(?:-(\d{1,9})|:([a-z0-9]+(?:-[a-z0-9]+)*))(?![\w/@-]|[.:]\w)/g;

/** The task IDs and doc references in a piece of plain text, in order. */
export function findRefs(text: string): RefMatch[] {
  const matches: RefMatch[] = [];
  for (const m of text.matchAll(REF)) {
    const [whole, handle, key, number, slug] = m;
    if (slug !== undefined && slug.length > 100) continue;
    const base = handle ? { handle } : {};
    const ref: TextRef =
      number !== undefined
        ? { kind: "task", key, number: Number(number), ...base }
        : { kind: "doc", key, slug: slug!, ...base };
    matches.push({ start: m.index, end: m.index + whole.length, text: whole, ref });
  }
  return matches;
}

export type RefContext = {
  /** The projects the viewer sees. */
  projects: readonly Pick<Project, "key" | "full_key">[];
  /** The project URL segment of the page the text is on (`BOT`, `ana%2FBOT`), if any. */
  currentSegment?: string;
};

/**
 * Where a reference points, or null to leave it as text. A full reference (`ana/BOT-42`) needs
 * the viewer to see that exact project. A bare one (`BOT-42`) needs exactly one project keyed
 * BOT, or, when the viewer sees two, the page it's written on to be one of them (in ana/BOT's
 * docs, `BOT-42` means ana/BOT-42); otherwise it's ambiguous and stays text.
 * Links use the full-form segment exactly when the key clashes, like the rest of the app.
 */
export function resolveRefHref(ref: TextRef, { projects, currentSegment }: RefContext): string | null {
  const clashes = clashingKeys(projects);
  let project: Pick<Project, "key" | "full_key"> | undefined;
  if (ref.handle) {
    const fullKey = `${ref.handle}/${ref.key}`;
    project = projects.find((p) => p.full_key === fullKey);
  } else {
    const candidates = projects.filter((p) => p.key === ref.key);
    if (candidates.length === 1) project = candidates[0];
    else if (candidates.length > 1 && currentSegment) {
      const here = segmentLabel(normalizeSegment(currentSegment));
      project = candidates.find((p) => p.full_key === here);
    }
  }
  if (!project) return null;
  const full = clashes.has(project.key);
  const segment = full ? toSegment(project.full_key) : project.key;
  if (ref.kind === "doc") return docHref(segment, ref.slug);
  const id = `${project.key}-${ref.number}`;
  return `/projects/${segment}/tasks/${full ? toSegment(`${project.full_key}-${ref.number}`) : id}`;
}

// A minimal mdast shape: enough to walk the tree without depending on @types/mdast.
type MdNode = { type: string; value?: string; children?: MdNode[]; [key: string]: unknown };

/** Nodes whose text is never linked: links already, code, raw HTML (which isn't rendered anyway). */
const SKIP = new Set(["link", "linkReference", "definition", "inlineCode", "code", "html"]);

/** Splits a text node's value into text and link nodes, or returns null when nothing links. */
function linkText(value: string, resolve: (ref: TextRef) => string | null): MdNode[] | null {
  const out: MdNode[] = [];
  let last = 0;
  for (const match of findRefs(value)) {
    const url = resolve(match.ref);
    if (!url) continue;
    if (match.start > last) out.push({ type: "text", value: value.slice(last, match.start) });
    out.push({ type: "link", url, title: null, children: [{ type: "text", value: match.text }] });
    last = match.end;
  }
  if (last === 0) return null;
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

/** Replaces references in the text nodes under `node` with links, in place. */
export function linkRefs(node: MdNode, resolve: (ref: TextRef) => string | null): void {
  if (!node.children || SKIP.has(node.type)) return;
  const children: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string") {
      const parts = linkText(child.value, resolve);
      if (parts) {
        children.push(...parts);
        continue;
      }
    } else {
      linkRefs(child, resolve);
    }
    children.push(child);
  }
  node.children = children;
}

/**
 * A remark plugin that links task IDs and doc references. It runs on the Markdown tree, so
 * the links it makes are ordinary `<a href>` that rehype-sanitize checks like any other.
 */
export function remarkRefLinks(options: { resolve: (ref: TextRef) => string | null }) {
  return (tree: unknown) => linkRefs(tree as MdNode, options.resolve);
}

/** Whether a link points inside the app's project pages, so it opens in the same tab. */
export const isInternalHref = (href: string | undefined): href is string =>
  !!href && /^\/projects(?:[/?#]|$)/.test(href);
