import ReactMarkdown from "react-markdown";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { findRefs, isInternalHref, remarkRefLinks, resolveRefHref, type RefContext, type TextRef } from "./ref-links";

const texts = (input: string) => findRefs(input).map((m) => m.text);

describe("findRefs", () => {
  it("finds task IDs and doc references", () => {
    expect(findRefs("see BOT-42 and BOT:getting-started")).toEqual([
      { start: 4, end: 10, text: "BOT-42", ref: { kind: "task", key: "BOT", number: 42 } },
      {
        start: 15,
        end: 34,
        text: "BOT:getting-started",
        ref: { kind: "doc", key: "BOT", slug: "getting-started" },
      },
    ]);
  });

  it("finds full forms with a workspace handle", () => {
    expect(findRefs("ana/BOT-42")[0].ref).toEqual({ kind: "task", key: "BOT", number: 42, handle: "ana" });
    expect(findRefs("my-team/AB12:api-v2")[0].ref).toEqual({
      kind: "doc",
      key: "AB12",
      slug: "api-v2",
      handle: "my-team",
    });
  });

  it("allows punctuation around references", () => {
    expect(texts("(BOT-42).")).toEqual(["BOT-42"]);
    expect(texts("BOT-1, BOT-2; BOT-3! BOT-4?")).toEqual(["BOT-1", "BOT-2", "BOT-3", "BOT-4"]);
    expect(texts("BOT-42: broken")).toEqual(["BOT-42"]);
    expect(texts("\"BOT:setup\" and 'BOT-7'")).toEqual(["BOT:setup", "BOT-7"]);
    expect(texts("[BOT-42]")).toEqual(["BOT-42"]);
    expect(texts("See BOT:setup.")).toEqual(["BOT:setup"]);
    expect(texts("BOT-42")).toEqual(["BOT-42"]);
  });

  it("ignores references glued to words, paths, URLs and emails", () => {
    for (const input of [
      "XXBOT-42",
      "aBOT-42",
      "1BOT-42",
      "BOT-42a",
      "BOT-42-1",
      "x.com/BOT-42",
      "a@BOT-42",
      "foo-BOT-42",
      "BOT-42/edit",
      "BOT-42.5",
      "BOT-42.txt",
      "?q=BOT-42",
      "#BOT-42",
      "_BOT-42",
      "BOT:setup.md",
      "BOT:setup/x",
      "BOT:setup-",
      "BOT:Setup",
      "x:BOT:setup",
    ]) {
      expect(texts(input), input).toEqual([]);
    }
  });

  it("ignores lowercase keys, times, schemes and other look-alikes", () => {
    for (const input of [
      "bot-42",
      "Bot-42",
      "10:30",
      "http:",
      "https:x",
      "B-42",
      "TOOLONG-42",
      "foo:bar",
      "NOTE: this",
      "BOT-",
      "BOT:",
      "BOT-1234567890",
    ]) {
      expect(texts(input), input).toEqual([]);
    }
  });

  it("drops a handle that isn't a handle instead of reading it as one", () => {
    expect(texts("Ana/BOT-42")).toEqual([]);
    expect(texts("-ana/BOT-42")).toEqual([]);
  });
});

const solo: RefContext = { projects: [{ key: "BOT", full_key: "pedro/BOT" }, { key: "WEB", full_key: "pedro/WEB" }] };
const clash: RefContext = {
  projects: [
    { key: "BOT", full_key: "pedro/BOT" },
    { key: "BOT", full_key: "ana/BOT" },
  ],
};

describe("resolveRefHref", () => {
  it("links refs to the viewer's projects with bare segments", () => {
    expect(resolveRefHref({ kind: "task", key: "BOT", number: 42 }, solo)).toBe("/projects/BOT/tasks/BOT-42");
    expect(resolveRefHref({ kind: "doc", key: "WEB", slug: "setup" }, solo)).toBe("/projects/WEB/docs/setup");
    expect(resolveRefHref({ kind: "task", key: "BOT", number: 1, handle: "pedro" }, solo)).toBe(
      "/projects/BOT/tasks/BOT-1",
    );
  });

  it("leaves unknown projects and handles as text", () => {
    expect(resolveRefHref({ kind: "task", key: "XYZ", number: 1 }, solo)).toBeNull();
    expect(resolveRefHref({ kind: "doc", key: "BOT", slug: "a", handle: "ana" }, solo)).toBeNull();
    expect(resolveRefHref({ kind: "task", key: "BOT", number: 1 }, { projects: [] })).toBeNull();
  });

  it("uses full-form segments when the key clashes", () => {
    expect(resolveRefHref({ kind: "task", key: "BOT", number: 42, handle: "ana" }, clash)).toBe(
      "/projects/ana%2FBOT/tasks/ana%2FBOT-42",
    );
    expect(resolveRefHref({ kind: "doc", key: "BOT", slug: "setup", handle: "pedro" }, clash)).toBe(
      "/projects/pedro%2FBOT/docs/setup",
    );
  });

  it("reads a bare clashing ref as the current project's, or leaves it as text", () => {
    const ref = { kind: "task", key: "BOT", number: 42 } as const;
    expect(resolveRefHref(ref, clash)).toBeNull();
    expect(resolveRefHref(ref, { ...clash, currentSegment: "BOT" })).toBeNull();
    expect(resolveRefHref(ref, { ...clash, currentSegment: "ana%2FBOT" })).toBe("/projects/ana%2FBOT/tasks/ana%2FBOT-42");
    expect(resolveRefHref(ref, { ...clash, currentSegment: "ANA%2fbot" })).toBe("/projects/ana%2FBOT/tasks/ana%2FBOT-42");
    expect(resolveRefHref(ref, { ...clash, currentSegment: "ana/BOT" })).toBe("/projects/ana%2FBOT/tasks/ana%2FBOT-42");
  });
});

describe("isInternalHref", () => {
  it("is true for the app's project paths only", () => {
    expect(isInternalHref("/projects/BOT/tasks/BOT-1")).toBe(true);
    expect(isInternalHref("/projects")).toBe(true);
    expect(isInternalHref("/projectsx")).toBe(false);
    expect(isInternalHref("//evil.com/projects/x")).toBe(false);
    expect(isInternalHref("https://evil.com/projects/x")).toBe(false);
    expect(isInternalHref("/api/v1/attachments/x")).toBe(false);
    expect(isInternalHref(undefined)).toBe(false);
  });
});

/** Renders Markdown like the app does, with the plugin, to HTML. */
const render = (markdown: string, context: RefContext = solo) =>
  renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      {
        remarkPlugins: [remarkGfm, [remarkRefLinks, { resolve: (ref: TextRef) => resolveRefHref(ref, context) }]],
        rehypePlugins: [rehypeSanitize],
      },
      markdown,
    ),
  );

describe("remarkRefLinks", () => {
  it("links refs in text, keeping the text around them", () => {
    expect(render("Fixed in (BOT-42). See BOT:setup.")).toBe(
      '<p>Fixed in (<a href="/projects/BOT/tasks/BOT-42">BOT-42</a>). See <a href="/projects/BOT/docs/setup">BOT:setup</a>.</p>',
    );
  });

  it("links inside emphasis, lists and headings", () => {
    expect(render("**BOT-1**")).toBe('<p><strong><a href="/projects/BOT/tasks/BOT-1">BOT-1</a></strong></p>');
    expect(render("# WEB:intro")).toBe('<h1><a href="/projects/WEB/docs/intro">WEB:intro</a></h1>');
    expect(render("- BOT-3")).toContain('<li><a href="/projects/BOT/tasks/BOT-3">BOT-3</a></li>');
  });

  it("leaves code, code blocks, links and URLs alone", () => {
    expect(render("`BOT-42`")).toBe("<p><code>BOT-42</code></p>");
    expect(render("```\nBOT-42 BOT:setup\n```")).toBe("<pre><code>BOT-42 BOT:setup\n</code></pre>");
    expect(render("[about BOT-42](https://x.com)")).toBe('<p><a href="https://x.com">about BOT-42</a></p>');
    expect(render("https://x.com/BOT-42")).toBe('<p><a href="https://x.com/BOT-42">https://x.com/BOT-42</a></p>');
    expect(render("www.x.com/BOT:setup")).toBe('<p><a href="http://www.x.com/BOT:setup">www.x.com/BOT:setup</a></p>');
  });

  it("leaves refs to projects the viewer doesn't see as text", () => {
    expect(render("XYZ-1 and BOT-2")).toBe('<p>XYZ-1 and <a href="/projects/BOT/tasks/BOT-2">BOT-2</a></p>');
    expect(render("BOT-1", clash)).toBe("<p>BOT-1</p>");
  });

  it("links full forms", () => {
    expect(render("ana/BOT-9", clash)).toBe('<p><a href="/projects/ana%2FBOT/tasks/ana%2FBOT-9">ana/BOT-9</a></p>');
  });
});
