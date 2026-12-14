import { describe, expect, test } from "vitest";
import { hiddenDocIds, plainText, rankDocs, searchTerms, snippet } from "./doc-search";

describe("searchTerms", () => {
  test("keeps words and phrase words, drops excluded ones and `or`", () => {
    expect(searchTerms('Deploy "Vercel setup" -docker or Fly')).toEqual(["deploy", "vercel", "setup", "fly"]);
    expect(searchTerms('-"not this" café')).toEqual(["café"]);
    expect(searchTerms("getting-started")).toEqual(["getting", "started"]);
    expect(searchTerms("deploy deploy")).toEqual(["deploy"]);
  });
});

describe("rankDocs", () => {
  const doc = (id: string, title: string, body: string, updated_at = "2026-01-01T00:00:00Z") => ({ id, title, body, updated_at });

  test("title matches come first, then more body matches, then the newest", () => {
    const bodyOnce = doc("a", "Notes", "how we deploy");
    const bodyOften = doc("b", "Ops", "deploy, deploy and deploy again");
    const title = doc("c", "Deploy guide", "");
    const newer = doc("d", "Notes 2", "how we deploy", "2026-02-01T00:00:00Z");
    expect(rankDocs([bodyOnce, bodyOften, title, newer], ["deploy"]).map((d) => d.id)).toEqual(["c", "b", "d", "a"]);
  });

  test("more query words in the title rank higher", () => {
    const one = doc("a", "Deploy", "vercel");
    const both = doc("b", "Deploy to Vercel", "");
    expect(rankDocs([one, both], ["deploy", "vercel"]).map((d) => d.id)).toEqual(["b", "a"]);
  });
});

describe("plainText", () => {
  test("drops Markdown markup, link targets and HTML", () => {
    expect(plainText("# Title\n\nSee [the guide](/x) and ![shot](/api/v1/attachments/1) **now** <b>x</b>\n- item")).toBe(
      "Title See the guide and shot now x item",
    );
  });

  test("keeps underscores and asterisks inside words and in code", () => {
    expect(plainText("## SUPABASE_URL")).toBe("SUPABASE_URL");
    expect(plainText("call snake_case_name with a*b and `my_var`")).toBe("call snake_case_name with a*b and my_var");
    expect(plainText("Python's `__init__` and `*args`")).toBe("Python's __init__ and *args");
    expect(plainText("```ts\nconst _private = a ** b;\n```\nafter **that**")).toBe(
      "ts const _private = a ** b; after that",
    );
  });

  test("drops emphasis markers around words", () => {
    expect(plainText("**bold**, _italic_, *em*, __strong__ and ~~gone~~")).toBe("bold, italic, em, strong and gone");
    expect(plainText("***both*** and _**mixed**_")).toBe("both and mixed");
  });

  test("an unclosed code span ends with its line", () => {
    expect(plainText("a `stray tick\n**bold**")).toBe("a stray tick bold");
  });

  test("keeps the other stripping: links, images, quotes, lists, tables", () => {
    expect(plainText("[![logo](/l.png)](https://x)\n> quote\n1. one\n| a | b_c |")).toBe(
      "logo quote one a b_c",
    );
  });

  test("is fast on long pathological lines", () => {
    const inputs = [
      "_ ".repeat(200_000),
      "a_".repeat(200_000),
      "*".repeat(400_000),
      "[".repeat(400_000),
      "[a](".repeat(100_000),
      "<".repeat(400_000),
      "`".repeat(400_000),
    ];
    for (const input of inputs) {
      const started = performance.now();
      plainText(input);
      snippet(input, ["a"]);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});

describe("snippet", () => {
  test("is plain text around the first match, with highlight offsets", () => {
    const body = `${"filler ".repeat(30)}the **deploy** steps are here ${"tail ".repeat(60)}`;
    const { text, highlights } = snippet(body, ["deploy"]);
    expect(text.startsWith("…")).toBe(true);
    expect(text.endsWith("…")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(202);
    expect(highlights).toHaveLength(1);
    const [start, end] = highlights[0];
    expect(text.slice(start, end)).toBe("deploy");
    expect(text).not.toMatch(/[*<>]/);
  });

  test("starts at the beginning when the match is near it, or when only the title matched", () => {
    expect(snippet("Deploy with care.", ["deploy"])).toEqual({ text: "Deploy with care.", highlights: [[0, 6]] });
    expect(snippet("Nothing relevant here.", ["deploy"])).toEqual({ text: "Nothing relevant here.", highlights: [] });
  });

  test("highlights every match in the window, case-insensitively", () => {
    const { text, highlights } = snippet("Café and CAFÉ", ["café"]);
    expect(highlights.map(([s, e]) => text.slice(s, e))).toEqual(["Café", "CAFÉ"]);
  });

  test("keeps underscores, and highlights an identifier searched for as a whole", () => {
    const terms = searchTerms("SUPABASE_URL");
    expect(terms).toEqual(["supabase", "url"]);
    const { text, highlights } = snippet("## SUPABASE_URL\n\nSet **SUPABASE_URL** and the url too.", terms);
    expect(text).toBe("SUPABASE_URL Set SUPABASE_URL and the url too.");
    expect(highlights.map(([s, e]) => text.slice(s, e))).toEqual(["SUPABASE_URL", "SUPABASE_URL", "url"]);
  });

  test("highlights only the matched part of an identifier", () => {
    const { text, highlights } = snippet("Set `SUPABASE_URL` and _deploy_.", ["supabase", "deploy"]);
    expect(text).toBe("Set SUPABASE_URL and deploy.");
    expect(highlights.map(([s, e]) => text.slice(s, e))).toEqual(["SUPABASE", "deploy"]);
  });

  test("highlight offsets line up after emphasis is dropped", () => {
    const body = `${"filler ".repeat(30)}**snake_case_name** and _a*b_ ${"tail ".repeat(60)}`;
    const { text, highlights } = snippet(body, ["snake", "case", "name", "b"]);
    expect(highlights.map(([s, e]) => text.slice(s, e))).toEqual(["snake_case_name", "b"]);
    expect(text).toContain("snake_case_name and a*b tail");
  });
});

describe("hiddenDocIds", () => {
  test("hides archived docs and everything under them", () => {
    const tree = [
      { id: "root", parent_id: null, archived_at: null },
      { id: "arch", parent_id: "root", archived_at: "2026-01-01" },
      { id: "child", parent_id: "arch", archived_at: null },
      { id: "grandchild", parent_id: "child", archived_at: null },
      { id: "sibling", parent_id: "root", archived_at: null },
    ];
    expect([...hiddenDocIds(tree)].sort()).toEqual(["arch", "child", "grandchild"]);
  });
});
