// Ranking and snippets for doc search (BOT-41).
//
// Postgres decides which docs match (`websearch_to_tsquery('simple', q)` against the doc's
// `search` vector, through PostgREST's `textSearch`). PostgREST can't order by `ts_rank` or
// return `ts_headline`, so the matches are ranked and given a snippet here, approximating
// the same 'simple' configuration: words are runs of letters and digits, lowercased, with no
// stemming. Title matches rank first, like weight A over B.

/**
 * The most matches ranked per search (the most recently updated ones): plenty for one
 * project's docs, and it bounds how much text a search reads.
 */
export const SEARCH_SCAN_LIMIT = 500;

/** Words in text, as the 'simple' config sees them (near enough): letters and digits, lowercased. */
const WORD = /[\p{L}\p{N}]+/gu;

function words(text: string): string[] {
  return (text.toLowerCase().match(WORD) ?? []) as string[];
}

/**
 * The words a web search query looks for: everything but excluded words (`-word`,
 * `-"a phrase"`) and the `or` operator. Quoted phrases count as their words.
 */
export function searchTerms(query: string): string[] {
  const terms = new Set<string>();
  // A quoted phrase or a single word, each maybe with a leading minus.
  for (const match of query.matchAll(/(-?)(?:"([^"]*)"?|([^\s"]+))/g)) {
    const [, minus, phrase, word] = match;
    if (minus) continue;
    if (word !== undefined && word.toLowerCase() === "or") continue;
    for (const w of words(phrase ?? word ?? "")) terms.add(w);
  }
  return [...terms];
}

export type RankableDoc = { id: string; title: string; body: string; updated_at: string };

export type DocScore = {
  /** How many of the query's words are in the title. */
  title: number;
  /** How often the query's words appear in the body, with diminishing returns per word. */
  body: number;
};

export function scoreDoc(doc: Pick<RankableDoc, "title" | "body">, terms: string[]): DocScore {
  const titleWords = new Set(words(doc.title));
  const counts = new Map<string, number>();
  for (const w of words(doc.body)) counts.set(w, (counts.get(w) ?? 0) + 1);
  return {
    title: terms.filter((t) => titleWords.has(t)).length,
    body: terms.reduce((sum, t) => sum + Math.log1p(counts.get(t) ?? 0), 0),
  };
}

/** Best match first: more query words in the title, then body score, then most recently updated. */
export function rankDocs<T extends RankableDoc>(docs: T[], terms: string[]): T[] {
  const scored = docs.map((doc) => ({ doc, score: scoreDoc(doc, terms) }));
  scored.sort(
    (a, b) =>
      b.score.title - a.score.title ||
      b.score.body - a.score.body ||
      b.doc.updated_at.localeCompare(a.doc.updated_at) ||
      a.doc.id.localeCompare(b.doc.id),
  );
  return scored.map((s) => s.doc);
}

/** Markdown reduced to readable text: link and image targets, markup and runs of whitespace dropped. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_~`|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export type Snippet = {
  /** Plain text (no HTML or Markdown), with "…" where it was cut. */
  text: string;
  /** `[start, end)` offsets (UTF-16, as in JavaScript strings) of matched words in `text`. */
  highlights: [number, number][];
};

export const SNIPPET_LENGTH = 200;
/** How much text to keep before the first match, so it has some context. */
const LEAD = 60;

/**
 * A short piece of the body around the first matched word, or its start when only the title
 * matched. Never cuts a word in half.
 */
export function snippet(body: string, terms: string[], length = SNIPPET_LENGTH): Snippet {
  const text = plainText(body);
  const wanted = new Set(terms);
  const matches = [...text.matchAll(WORD)].filter((m) => wanted.has(m[0].toLowerCase()));

  let start = 0;
  const first = matches[0]?.index;
  if (first !== undefined && first > LEAD) {
    start = first - LEAD;
    // Start at the next word, not halfway through one.
    const space = text.indexOf(" ", start);
    start = space === -1 || space >= first ? first : space + 1;
  }
  let end = Math.min(text.length, start + length);
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > start) end = space;
  }

  const prefix = start > 0 ? "…" : "";
  const out = prefix + text.slice(start, end) + (end < text.length ? "…" : "");
  const highlights: [number, number][] = [];
  for (const m of matches) {
    const from = m.index;
    const to = from + m[0].length;
    if (from >= start && to <= end) highlights.push([from - start + prefix.length, to - start + prefix.length]);
  }
  return { text: out, highlights };
}

/**
 * Docs to leave out of results because they or a page above them is archived (archiving a
 * page hides its subtree). `tree` is every doc in the project, without bodies.
 */
export function hiddenDocIds(tree: { id: string; parent_id: string | null; archived_at: string | null }[]): Set<string> {
  const byId = new Map(tree.map((d) => [d.id, d]));
  const hidden = new Map<string, boolean>();
  const isHidden = (id: string, seen = new Set<string>()): boolean => {
    const known = hidden.get(id);
    if (known !== undefined) return known;
    const doc = byId.get(id);
    if (!doc || seen.has(id)) return false;
    seen.add(id);
    const result = doc.archived_at !== null || (doc.parent_id !== null && isHidden(doc.parent_id, seen));
    hidden.set(id, result);
    return result;
  };
  return new Set(tree.filter((d) => isHidden(d.id)).map((d) => d.id));
}
