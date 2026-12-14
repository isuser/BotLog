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

/**
 * Markdown reduced to readable text: link and image targets, markup and runs of whitespace
 * dropped. Bodies can be long and are anyone's text, so every step is a linear scan or a
 * regex that can't backtrack much.
 */
export function plainText(markdown: string): string {
  const linked = stripLinks(stripLinks(markdown, true), false);
  const text = stripTags(linked).replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "");
  return stripInlineMarkup(text).replace(/\s+/g, " ").trim();
}

/**
 * `![alt](target)` (with `images`) or `[text](target)` (without) become their text, like
 * `/!\[([^\]]*)\]\([^)]*\)/g` and `/\[([^\]]*)\]\([^)]*\)/g` would, without those regexes'
 * quadratic time on many `[` and no `]`: the closing `]` and `)` are remembered between
 * tries, so the text is scanned once.
 */
function stripLinks(s: string, images: boolean): string {
  const out: string[] = [];
  let at = 0; // Start of the text not yet copied to `out`.
  let close = -1;
  let paren = -1;
  for (let open = s.indexOf("["); open !== -1; open = s.indexOf("[", open + 1)) {
    if (open < at || (images && s[open - 1] !== "!")) continue;
    if (close < open) close = s.indexOf("]", open);
    if (close === -1) break;
    if (s[close + 1] !== "(") continue;
    if (paren < close + 2) paren = s.indexOf(")", close + 2);
    if (paren === -1) break;
    out.push(s.slice(at, images ? open - 1 : open), s.slice(open + 1, close));
    at = paren + 1;
  }
  out.push(s.slice(at));
  return out.join("");
}

/** HTML tags become a space, like `/<[^>]*>/g` would, in one scan. */
function stripTags(s: string): string {
  const out: string[] = [];
  let at = 0;
  for (let open = s.indexOf("<"); open !== -1; open = s.indexOf("<", at)) {
    const close = s.indexOf(">", open);
    if (close === -1) break;
    out.push(s.slice(at, open), " ");
    at = close + 1;
  }
  out.push(s.slice(at));
  return out.join("");
}

const WORD_CHAR = /^[\p{L}\p{N}]$/u;
const isWordChar = (c: string | undefined) => c !== undefined && WORD_CHAR.test(c);

/**
 * Drops inline markup in one scan: backticks, `~` and table `|` go, and so do `*` and `_`
 * used for emphasis. A run of `*` or `_` between two letters or digits (`SUPABASE_URL`,
 * `a*b`) is part of the text and stays, and so does everything inside code
 * (`` `__init__` `` or a fenced block), where only the backticks go.
 */
function stripInlineMarkup(s: string): string {
  const out: string[] = [];
  let at = 0; // Start of the text not yet copied to `out`.
  let lineStart = 0;
  let fence = false; // Inside a ``` block.
  let code = false; // Inside an inline `code` span, which ends with its line at the latest.
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === "\n") {
      lineStart = i + 1;
      code = false;
      i++;
      continue;
    }
    if (c !== "`" && c !== "*" && c !== "_" && c !== "~" && c !== "|") {
      i++;
      continue;
    }
    let end = i + 1;
    while (s[end] === c) end++;
    let drop = true;
    if (c === "`") {
      if (end - i >= 3 && i - lineStart <= 3 && /^[ \t]*$/.test(s.slice(lineStart, i))) {
        fence = !fence;
        code = false;
      } else if (!fence) {
        code = !code;
      }
    } else if (fence || code) {
      drop = false;
    } else if (c === "*" || c === "_") {
      drop = !(isWordChar(s[i - 1]) && isWordChar(s[end]));
    }
    if (drop) {
      out.push(s.slice(at, i));
      at = end;
    }
    i = end;
  }
  out.push(s.slice(at));
  return out.join("");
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
    if (from < start || to > end) continue;
    const range: [number, number] = [from - start + prefix.length, to - start + prefix.length];
    // Matched words joined only by `_` or `-` (`SUPABASE_URL`, `getting-started`) are one
    // highlight: searching for the identifier looks for each of its words.
    const last = highlights.at(-1);
    if (last && /^[_-]+$/.test(out.slice(last[1], range[0]))) last[1] = range[1];
    else highlights.push(range);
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
