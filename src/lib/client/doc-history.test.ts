import { describe, expect, test } from "vitest";
import {
  defaultRevision,
  docHistoryHref,
  docRevisionsPath,
  matchesDoc,
  parseVersionParam,
  restoreReplacesLatest,
  revisionEntries,
} from "./doc-history";
import { isDocKey } from "./docs";
import type { DocRevisionSummary } from "./types";

const revision = (version: number, title = "Page") => ({ id: `r${version}`, version, title }) as DocRevisionSummary;

describe("revisionEntries", () => {
  test("marks the newest as current and title changes against the one before", () => {
    const entries = revisionEntries([revision(5, "Renamed"), revision(3, "Page"), revision(1, "Page")], true);
    expect(entries.map(({ current, created, newTitle }) => ({ current, created, newTitle }))).toEqual([
      { current: true, created: false, newTitle: "Renamed" },
      { current: false, created: false, newTitle: null },
      { current: false, created: true, newTitle: null },
    ]);
  });

  test("the oldest loaded one isn't the first while more are left to load", () => {
    const entries = revisionEntries([revision(9), revision(8)], false);
    expect(entries.at(-1)).toMatchObject({ created: false, newTitle: null });
  });

  test("a page with one revision is both current and created", () => {
    expect(revisionEntries([revision(1)], true)[0]).toMatchObject({ current: true, created: true });
  });
});

describe("parseVersionParam", () => {
  test("takes positive whole numbers only", () => {
    expect(parseVersionParam("12")).toBe(12);
    for (const bad of [null, "", "0", "-1", "1.5", "abc", "1e3", "9999999999"]) expect(parseVersionParam(bad)).toBeNull();
  });
});

describe("defaultRevision", () => {
  test("the URL's version wins, else the one before the current one, else the only one", () => {
    expect(defaultRevision([revision(5), revision(3)], 1)).toBe(1);
    expect(defaultRevision([revision(5), revision(3)], null)).toBe(3);
    expect(defaultRevision([revision(5)], null)).toBe(5);
    expect(defaultRevision([], null)).toBeNull();
  });
});

describe("matchesDoc", () => {
  test("compares title and body", () => {
    expect(matchesDoc({ title: "A", body: "x" }, { title: "A", body: "x" })).toBe(true);
    expect(matchesDoc({ title: "A", body: "x" }, { title: "B", body: "x" })).toBe(false);
    expect(matchesDoc({ title: "A", body: "x" }, { title: "A", body: "y" })).toBe(false);
  });
});

describe("restoreReplacesLatest", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  const latest = (author: DocRevisionSummary["author"], minutesAgo: number) =>
    ({ author, created_at: new Date(now - minutesAgo * 60_000).toISOString() }) as DocRevisionSummary;
  const me = { type: "user" as const, id: "me", name: "Me", email: "me@example.com" };

  test("the viewer's own recent revision is replaced", () => {
    expect(restoreReplacesLatest(latest(me, 2), "me", now)).toBe(true);
  });

  test("not when it's older, someone else's, an agent's, or unknown", () => {
    expect(restoreReplacesLatest(latest(me, 6), "me", now)).toBe(false);
    expect(restoreReplacesLatest(latest({ ...me, id: "other" }, 1), "me", now)).toBe(false);
    const agent = { type: "agent" as const, id: "me", name: "Bot", avatar: null, owner: null };
    expect(restoreReplacesLatest(latest(agent, 1), "me", now)).toBe(false);
    expect(restoreReplacesLatest(undefined, "me", now)).toBe(false);
    expect(restoreReplacesLatest(latest(me, 1), undefined, now)).toBe(false);
  });
});

test("paths: the history page sits under the doc's, and revision keys are doc keys", () => {
  expect(docHistoryHref("BOT", "getting-started")).toBe("/projects/BOT/docs/getting-started/history");
  expect(isDocKey(docRevisionsPath("abc"))).toBe(true);
  expect(isDocKey(`${docRevisionsPath("abc")}/3`)).toBe(true);
});
