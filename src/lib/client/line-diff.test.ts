import { describe, expect, test } from "vitest";
import { diffLines, diffStats, foldUnchanged, splitLines, type DiffLine } from "./line-diff";

const before = (lines: DiffLine[]) => lines.filter((l) => l.type !== "added").map((l) => l.text);
const after = (lines: DiffLine[]) => lines.filter((l) => l.type !== "removed").map((l) => l.text);
const marks = (lines: DiffLine[]) => lines.map((l) => `${l.type === "added" ? "+" : l.type === "removed" ? "-" : " "}${l.text}`);

/** The length of the longest common subsequence, the slow way, to check the diff is minimal. */
function lcs(a: string[], b: string[]) {
  const row = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = x === b[j - 1] ? diag + 1 : Math.max(row[j], row[j - 1]);
      diag = up;
    }
  }
  return row[b.length];
}

describe("splitLines", () => {
  test("splits on any line break and drops the final newline's empty line", () => {
    expect(splitLines("a\r\nb\nc\n")).toEqual(["a", "b", "c"]);
    expect(splitLines("a\n\n")).toEqual(["a", ""]);
    expect(splitLines("")).toEqual([]);
  });
});

describe("diffLines", () => {
  test("identical texts are all the same", () => {
    expect(diffLines("a\nb", "a\nb")).toEqual([
      { type: "same", text: "a" },
      { type: "same", text: "b" },
    ]);
  });

  test("an empty side is all added or all removed", () => {
    expect(marks(diffLines("", "a\nb")!)).toEqual(["+a", "+b"]);
    expect(marks(diffLines("a\nb", "")!)).toEqual(["-a", "-b"]);
    expect(diffLines("", "")).toEqual([]);
  });

  test("a changed line reads as removed then added, between unchanged lines", () => {
    expect(marks(diffLines("# Title\nold line\nend", "# Title\nnew line\nend")!)).toEqual([
      " # Title",
      "-old line",
      "+new line",
      " end",
    ]);
  });

  test("insertions and deletions in the middle", () => {
    expect(marks(diffLines("a\nb\nc\nd", "a\nc\nx\nd")!)).toEqual([" a", "-b", " c", "+x", " d"]);
  });

  test("a trailing newline doesn't count as a change", () => {
    expect(diffStats(diffLines("a\nb\n", "a\nb")!)).toEqual({ added: 0, removed: 0 });
  });

  test("random edits: both sides come back and the diff is minimal", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const words = ["a", "b", "c", "d", ""];
    for (let run = 0; run < 300; run++) {
      const a = Array.from({ length: Math.floor(random() * 15) }, () => words[Math.floor(random() * words.length)]);
      const b = Array.from({ length: Math.floor(random() * 15) }, () => words[Math.floor(random() * words.length)]);
      // Lines joined with a trailing newline so empty lines survive the split.
      const lines = diffLines(a.map((l) => `${l}\n`).join(""), b.map((l) => `${l}\n`).join(""))!;
      expect(before(lines)).toEqual(a);
      expect(after(lines)).toEqual(b);
      expect(lines.filter((l) => l.type === "same")).toHaveLength(lcs(a, b));
    }
  });

  test("gives up past the line limit", () => {
    const big = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    expect(diffLines(big, big, { maxLines: 50 })).toBeNull();
    expect(diffLines(big, big, { maxLines: 60 })).not.toBeNull();
  });

  test("gives up past the edit limit, but common ends don't count", () => {
    const same = Array.from({ length: 100 }, (_, i) => `same ${i}`);
    const a = [...same, "x1", "x2", "x3", ...same].join("\n");
    const b = [...same, "y1", "y2", "y3", ...same].join("\n");
    expect(diffLines(a, b, { maxEdits: 5 })).toBeNull();
    expect(diffStats(diffLines(a, b, { maxEdits: 6 })!)).toEqual({ added: 3, removed: 3 });
  });

  test("a large doc with a few changes stays fast", () => {
    const lines = Array.from({ length: 9_000 }, (_, i) => `line ${i} of a long page`);
    const changed = [...lines];
    changed[10] = "changed near the top";
    changed[4_500] = "changed in the middle";
    changed.splice(8_000, 3);
    const started = performance.now();
    const diff = diffLines(lines.join("\n"), changed.join("\n"))!;
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(diffStats(diff)).toEqual({ added: 2, removed: 5 });
  });

  test("completely different large texts give up instead of hanging", () => {
    const a = Array.from({ length: 5_000 }, (_, i) => `a ${i}`).join("\n");
    const b = Array.from({ length: 5_000 }, (_, i) => `b ${i}`).join("\n");
    const started = performance.now();
    expect(diffLines(a, b)).toBeNull();
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("foldUnchanged", () => {
  const same = (n: number, prefix = "s") => Array.from({ length: n }, (_, i) => ({ type: "same" as const, text: `${prefix}${i}` }));
  const change: DiffLine = { type: "added", text: "new" };

  test("keeps context around a change and folds the rest", () => {
    const blocks = foldUnchanged([...same(10, "a"), change, ...same(10, "b")], 2);
    expect(blocks.map((b) => [b.type, b.lines.length])).toEqual([
      ["skip", 8],
      ["lines", 5],
      ["skip", 8],
    ]);
    expect(blocks[1].lines.map((l) => l.text)).toEqual(["a8", "a9", "new", "b0", "b1"]);
  });

  test("folds between two changes only when it hides more than one line", () => {
    expect(foldUnchanged([change, ...same(7), change], 3).map((b) => b.type)).toEqual(["lines"]);
    expect(foldUnchanged([change, ...same(8), change], 3).map((b) => [b.type, b.lines.length])).toEqual([
      ["lines", 4],
      ["skip", 2],
      ["lines", 4],
    ]);
  });

  test("no changes is one fold, and nothing is nothing", () => {
    expect(foldUnchanged(same(5)).map((b) => b.type)).toEqual(["skip"]);
    expect(foldUnchanged([])).toEqual([]);
  });

  test("every line is kept, folded or shown", () => {
    const lines = [...same(20, "a"), change, ...same(3, "b"), change, ...same(20, "c")];
    expect(foldUnchanged(lines).flatMap((b) => b.lines)).toEqual(lines);
  });
});
