// A line diff (Myers' O(ND) algorithm) for comparing doc versions in the browser.
//
// Docs can be 500k characters, so the work is capped: common lines at the start and end are
// trimmed first (cheap, and most edits touch one place), and past `maxLines` lines or `maxEdits`
// changed lines in between, `diffLines` gives up and returns null instead of hanging the tab.

export type DiffLine = { type: "same" | "added" | "removed"; text: string };

export type DiffLimits = { maxLines?: number; maxEdits?: number };

/** Lines of all of both texts above which the diff isn't tried. */
export const MAX_DIFF_LINES = 20_000;
/** Added plus removed lines above which the diff stops (memory and time grow with its square). */
export const MAX_DIFF_EDITS = 2_000;

/** Splits text into lines; "\r\n" counts as one break and a final newline adds no empty line. */
export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/**
 * The lines of `before` and `after` in order, each the same in both, only in `after` (added)
 * or only in `before` (removed); within a change, removed lines come before added ones. Null
 * when the texts are too large or too different to compare within the limits.
 */
export function diffLines(before: string, after: string, limits: DiffLimits = {}): DiffLine[] | null {
  const maxLines = limits.maxLines ?? MAX_DIFF_LINES;
  const maxEdits = limits.maxEdits ?? MAX_DIFF_EDITS;
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length + b.length > maxLines) return null;

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const middle = myers(a.slice(start, endA), b.slice(start, endB), maxEdits);
  if (!middle) return null;
  return [
    ...a.slice(0, start).map((text) => ({ type: "same" as const, text })),
    ...middle,
    ...a.slice(endA).map((text) => ({ type: "same" as const, text })),
  ];
}

/** Myers' greedy shortest edit script, keeping each step's frontier to walk the path back. */
function myers(a: string[], b: string[], maxEdits: number): DiffLine[] | null {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ type: "added", text }));
  if (m === 0) return a.map((text) => ({ type: "removed", text }));

  // Compare numbers, not strings: each distinct line gets an id.
  const ids = new Map<string, number>();
  const id = (line: string) => {
    let value = ids.get(line);
    if (value === undefined) ids.set(line, (value = ids.size));
    return value;
  };
  const x0 = Int32Array.from(a, id);
  const y0 = Int32Array.from(b, id);

  const limit = Math.min(n + m, maxEdits);
  const offset = limit + 1;
  const v = new Int32Array(2 * limit + 3);
  const trace: Int32Array[] = [];
  let found = -1;

  for (let d = 0; d <= limit && found < 0; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && x0[x] === y0[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;

  // Walk back from (n, m): each step d came from diagonal k-1 (an insert) or k+1 (a delete),
  // after a run of equal lines. trace[d] is v before step d, sliced to diagonals -d-1..d+1.
  const out: DiffLine[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d];
    const at = (k: number) => prev[k + d + 1];
    const k = x - y;
    const fromInsert = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const prevK = fromInsert ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      out.push({ type: "same", text: a[--x] });
      y--;
    }
    if (fromInsert) out.push({ type: "added", text: b[--y] });
    else out.push({ type: "removed", text: a[--x] });
  }
  while (x > 0 && y > 0) {
    out.push({ type: "same", text: a[--x] });
    y--;
  }
  out.reverse();
  return groupChanges(out);
}

/** Within each run of changes, removed lines first, then added ones, so a change reads as old → new. */
function groupChanges(lines: DiffLine[]): DiffLine[] {
  const out: DiffLine[] = [];
  let removed: DiffLine[] = [];
  let added: DiffLine[] = [];
  const flush = () => {
    out.push(...removed, ...added);
    removed = [];
    added = [];
  };
  for (const line of lines) {
    if (line.type === "same") {
      flush();
      out.push(line);
    } else (line.type === "removed" ? removed : added).push(line);
  }
  flush();
  return out;
}

export type DiffBlock =
  | { type: "lines"; lines: DiffLine[] }
  /** Unchanged lines left out between changes; `lines` has them for showing on request. */
  | { type: "skip"; lines: DiffLine[] };

/**
 * The diff with long unchanged runs folded away, keeping `context` lines around each change.
 * A fold that would hide fewer lines than it takes to say so isn't made.
 */
export function foldUnchanged(lines: readonly DiffLine[], context = 3): DiffBlock[] {
  const blocks: DiffBlock[] = [];
  let shown: DiffLine[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type !== "same") {
      shown.push(lines[i++]);
      continue;
    }
    let end = i;
    while (end < lines.length && lines[end].type === "same") end++;
    const keepBefore = i === 0 ? 0 : context;
    const keepAfter = end === lines.length ? 0 : context;
    if (end - i - keepBefore - keepAfter > 1) {
      shown.push(...lines.slice(i, i + keepBefore));
      if (shown.length) blocks.push({ type: "lines", lines: shown });
      blocks.push({ type: "skip", lines: lines.slice(i + keepBefore, end - keepAfter) });
      shown = lines.slice(end - keepAfter, end);
    } else {
      shown.push(...lines.slice(i, end));
    }
    i = end;
  }
  if (shown.length) blocks.push({ type: "lines", lines: shown });
  return blocks;
}

/** How many lines were added and removed. */
export function diffStats(lines: readonly DiffLine[]) {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.type === "added") added++;
    else if (line.type === "removed") removed++;
  }
  return { added, removed };
}
