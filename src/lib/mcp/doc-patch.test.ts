import { describe, expect, test } from "vitest";
import { applyDocEdits, DOC_BODY_MAX, DocPatchError, headings } from "./doc-patch";

const DOC = `# Guide

Intro.

## Setup

Install it.

### Env

Set KEY.

## Usage

Run it.
`;

describe("headings", () => {
  test("finds ATX headings and skips fenced code", () => {
    const lines = "# A\n```md\n# not a heading\n```\n## B ##\n~~~\n## nope\n~~~\n#NoSpace\n#".split("\n");
    expect(headings(lines)).toEqual([
      { line: 0, level: 1, text: "A" },
      { line: 4, level: 2, text: "B" },
      { line: 9, level: 1, text: "" },
    ]);
  });
});

describe("replace_section", () => {
  test("replaces the text under a heading, subsections included, and keeps the heading", () => {
    const out = applyDocEdits(DOC, [{ op: "replace_section", heading: "## Setup", content: "Use Docker.\n" }]);
    expect(out).toBe(`# Guide

Intro.

## Setup

Use Docker.

## Usage

Run it.
`);
  });

  test("matches a heading by text at any level, case-insensitively, and works at the end of the doc", () => {
    const out = applyDocEdits(DOC, [{ op: "replace_section", heading: "usage", content: "Run it twice." }]);
    expect(out.endsWith("## Usage\n\nRun it twice.")).toBe(true);
  });

  test("a subsection ends at the next heading of the same or higher level", () => {
    const out = applyDocEdits(DOC, [{ op: "replace_section", heading: "Env", content: "Set TOKEN." }]);
    expect(out).toContain("### Env\n\nSet TOKEN.\n\n## Usage");
  });

  test("empty content clears the section", () => {
    const out = applyDocEdits(DOC, [{ op: "replace_section", heading: "Setup", content: "" }]);
    expect(out).toContain("## Setup\n\n## Usage");
  });

  test("unknown or ambiguous headings fail with the doc's headings listed", () => {
    expect(() => applyDocEdits(DOC, [{ op: "replace_section", heading: "Install", content: "x" }])).toThrow(
      /No heading "Install"\. Headings in this doc: # Guide, ## Setup, ### Env, ## Usage\./,
    );
    const twice = "## Notes\na\n# Part 2\n### Notes\nb\n";
    expect(() => applyDocEdits(twice, [{ op: "replace_section", heading: "Notes", content: "x" }])).toThrow(/2 headings match/);
    expect(applyDocEdits(twice, [{ op: "replace_section", heading: "### Notes", content: "x" }])).toBe(
      "## Notes\na\n# Part 2\n### Notes\n\nx",
    );
  });
});

describe("append", () => {
  test("adds to the end of the doc, or of an empty doc", () => {
    expect(applyDocEdits("# A\n\ntext\n\n\n", [{ op: "append", content: "More.\n" }])).toBe("# A\n\ntext\n\nMore.\n");
    expect(applyDocEdits("", [{ op: "append", content: "First." }])).toBe("First.\n");
  });

  test("adds to the end of a section, after its subsections", () => {
    const out = applyDocEdits(DOC, [{ op: "append", heading: "Setup", content: "- Also this." }]);
    expect(out).toContain("Set KEY.\n\n- Also this.\n\n## Usage");
  });
});

describe("replace", () => {
  test("replaces text that occurs once", () => {
    expect(applyDocEdits(DOC, [{ op: "replace", find: "Install it.", replace: "Install it with pnpm." }])).toContain(
      "Install it with pnpm.",
    );
  });

  test("fails when the text is missing or repeated, unless all is set", () => {
    expect(() => applyDocEdits(DOC, [{ op: "replace", find: "nope", replace: "x" }])).toThrow(/Text not found/);
    expect(() => applyDocEdits(DOC, [{ op: "replace", find: "it.", replace: "x" }])).toThrow(/occurs 2 times/);
    expect(applyDocEdits(DOC, [{ op: "replace", find: "it.", replace: "x", all: true }])).not.toContain("it.");
    expect(() => applyDocEdits(DOC, [{ op: "replace", find: "", replace: "x" }])).toThrow(/needs the text/);
  });

  test("replacement text with $ patterns is inserted literally", () => {
    expect(applyDocEdits("cost: X", [{ op: "replace", find: "X", replace: "$& $1 $$" }])).toBe("cost: $& $1 $$");
  });
});

describe("several edits", () => {
  test("apply in order, and one failure names the edit and saves nothing", () => {
    const out = applyDocEdits(DOC, [
      { op: "replace", find: "Intro.", replace: "Welcome." },
      { op: "append", content: "## FAQ\n\nNone yet." },
    ]);
    expect(out.startsWith("# Guide\n\nWelcome.")).toBe(true);
    expect(out.endsWith("## FAQ\n\nNone yet.\n")).toBe(true);

    let error: unknown;
    try {
      applyDocEdits(DOC, [
        { op: "replace", find: "Intro.", replace: "Welcome." },
        { op: "replace_section", heading: "Missing", content: "x" },
      ]);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(DocPatchError);
    expect((error as Error).message).toMatch(/^Edit 2 \(replace_section\): No heading "Missing".*No edits were saved\.$/);
  });
});

describe("limits", () => {
  test("edits can't grow the body past the limit, checked before building it", () => {
    const body = "a".repeat(DOC_BODY_MAX);
    expect(() => applyDocEdits(body, [{ op: "replace", find: "a", replace: "x".repeat(10_000), all: true }])).toThrow(
      /would be 5000000000 characters; docs can be at most 500000/,
    );
    expect(() => applyDocEdits(body, [{ op: "append", content: "more" }])).toThrow(/at most 500000/);
    const nearly = "a".repeat(DOC_BODY_MAX - 10);
    expect(() =>
      applyDocEdits(nearly, Array.from({ length: 3 }, () => ({ op: "append" as const, content: "bbbb" }))),
    ).toThrow(/^Edit 2 \(append\)/);
  });

  test("long lines and runs of spaces stay fast", () => {
    const spaces = " ".repeat(400_000);
    const start = performance.now();
    applyDocEdits(`# a${spaces}b\n`, [{ op: "append", heading: "a b", content: `${spaces.slice(0, 1000)}x` }]);
    applyDocEdits("doc", [{ op: "append", content: `${" ".repeat(400_000)}x` }]);
    applyDocEdits(`## T\n${" ".repeat(400_000)}\n`, [{ op: "replace_section", heading: "T", content: `${"\n".repeat(1000)}x` }]);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  test("closing hashes are only stripped after a space", () => {
    expect(headings(["## C# ##", "## C#", "### ###", "# a#b #"]).map((h) => h.text)).toEqual(["C#", "C#", "", "a#b"]);
  });
});
