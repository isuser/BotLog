import { describe, expect, test } from "vitest";
import { buildDocTree, docAncestors, docApiPath, docHref, flattenDocTree, highlightParts, isDocKey, moveTargets } from "./docs";
import type { DocSummary } from "./types";

const doc = (id: string, parent_id: string | null, position: string) =>
  ({ id, parent_id, position, title: id, slug: id }) as DocSummary;

describe("buildDocTree", () => {
  test("nests pages under their parents in position order", () => {
    const tree = buildDocTree([doc("b", null, "a1"), doc("c", "a", "a1"), doc("a", null, "a0"), doc("d", "a", "a0")]);
    const shape = (nodes: ReturnType<typeof buildDocTree>): unknown => nodes.map((n) => [n.id, shape(n.children)]);
    expect(shape(tree)).toEqual([["a", [["d", []], ["c", []]]], ["b", []]]);
  });

  test("a page whose parent isn't listed shows at the top level", () => {
    expect(buildDocTree([doc("orphan", "gone", "a0")]).map((n) => n.id)).toEqual(["orphan"]);
  });

  test("positions compare by byte order, like the database", () => {
    expect(buildDocTree([doc("lower", null, "a"), doc("upper", null, "Z")]).map((n) => n.id)).toEqual(["upper", "lower"]);
  });
});

describe("docAncestors", () => {
  test("lists the pages above, top level first, and stops on loops or missing parents", () => {
    const docs = [doc("root", null, "a0"), doc("mid", "root", "a0"), doc("leaf", "mid", "a0")];
    expect(docAncestors(docs, "leaf").map((d) => d.id)).toEqual(["root", "mid"]);
    expect(docAncestors(docs, "root")).toEqual([]);
    expect(docAncestors([doc("x", "y", "a0"), doc("y", "x", "a0")], "x").map((d) => d.id)).toEqual(["y"]);
    expect(docAncestors([doc("x", "missing", "a0")], "x")).toEqual([]);
  });
});

describe("paths", () => {
  test("app and API paths, for bare and full-form project segments", () => {
    expect(docHref("BOT", "setup")).toBe("/projects/BOT/docs/setup");
    expect(docApiPath("BOT", "setup")).toBe("/docs/BOT%3Asetup");
    expect(docApiPath("ana%2FBOT", "setup")).toBe("/docs/ana%2FBOT%3Asetup");
  });

  test("isDocKey picks doc trees, searches and docs, not other project keys", () => {
    for (const key of ["/projects/BOT/docs", "/projects/ana%2FBOT/docs/search?q=x", "/docs/BOT%3Asetup"]) {
      expect(isDocKey(key), key).toBe(true);
    }
    for (const key of ["/projects/BOT", "/projects/BOT/tasks", "/projects/BOT/docsx", "/tasks/BOT-1"]) {
      expect(isDocKey(key), key).toBe(false);
    }
  });
});

describe("highlightParts", () => {
  test("splits around the matches and ignores bad offsets", () => {
    expect(highlightParts("run the deploy now", [[8, 14]])).toEqual([
      { text: "run the ", match: false },
      { text: "deploy", match: true },
      { text: " now", match: false },
    ]);
    expect(highlightParts("abc", [[2, 1], [0, 9], [1, 2]])).toEqual([
      { text: "a", match: false },
      { text: "b", match: true },
      { text: "c", match: false },
    ]);
  });
});

describe("moveTargets", () => {
  const docs = [
    doc("a", null, "a0"),
    doc("a1", "a", "a0"),
    doc("a1x", "a1", "a0"),
    doc("a2", "a", "a1"),
    doc("b", null, "a1"),
  ];

  test("flattens the tree in reading order with depths", () => {
    expect(flattenDocTree(buildDocTree(docs)).map(({ doc, depth }) => `${doc.id}:${depth}`)).toEqual([
      "a:0", "a1:1", "a1x:2", "a2:1", "b:0",
    ]);
  });

  test("leaves out the page and everything under it", () => {
    expect(moveTargets(docs, "a1").map(({ doc }) => doc.id)).toEqual(["a", "a2", "b"]);
    expect(moveTargets(docs, "a").map(({ doc }) => doc.id)).toEqual(["b"]);
    expect(moveTargets(docs, "b").map(({ doc }) => doc.id)).toEqual(["a", "a1", "a1x", "a2"]);
  });
});
