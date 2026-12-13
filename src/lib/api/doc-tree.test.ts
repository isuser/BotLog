import { describe, expect, test } from "vitest";
import { keyBetween, visibleDocs } from "./doc-tree";

describe("keyBetween", () => {
  test("goes between neighbours, or past the one there is", () => {
    const first = keyBetween(null, null);
    const last = keyBetween(first, null);
    expect(last > first).toBe(true);
    const middle = keyBetween(first, last);
    expect(middle > first && middle < last).toBe(true);
    const top = keyBetween(null, first);
    expect(top < first).toBe(true);
  });

  test("out-of-order neighbours: right after the one above, or an error when both were asked for", () => {
    const a = keyBetween(null, null);
    const b = keyBetween(a, null);
    expect(keyBetween(b, a) > b).toBe(true);
    expect(keyBetween(a, a) > a).toBe(true);
    expect(() => keyBetween(b, a, true)).toThrow(/after_id must be above before_id/);
  });
});

describe("visibleDocs", () => {
  const doc = (id: string, parent_id: string | null = null) => ({ id, parent_id });

  test("hides everything under an archived page, however deep", () => {
    const active = [doc("a"), doc("b", "a"), doc("c", "x"), doc("d", "c"), doc("e", "d"), doc("f", "b")];
    expect(visibleDocs(active, ["x"]).map((d) => d.id)).toEqual(["a", "b", "f"]);
  });

  test("keeps pages whose parent isn't known (past the cap)", () => {
    expect(visibleDocs([doc("a", "unknown")], []).map((d) => d.id)).toEqual(["a"]);
  });

  test("doesn't loop on a malformed cycle", () => {
    expect(visibleDocs([doc("a", "b"), doc("b", "a")], []).map((d) => d.id)).toEqual(["a", "b"]);
  });
});
