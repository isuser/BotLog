import { describe, expect, test } from "vitest";
import { createDocSchema, moveDocSchema, updateDocSchema } from "./schemas";

describe("doc schemas", () => {
  test("create needs a title; slugs are trimmed, lowercased and file-friendly", () => {
    expect(createDocSchema.parse({ title: "  Intro  ", slug: " Getting-Started " })).toEqual({
      title: "Intro",
      slug: "getting-started",
    });
    expect(createDocSchema.parse({ title: "Child", parent_id: null, after_id: "BOT:intro" })).toMatchObject({
      parent_id: null,
      after_id: "BOT:intro",
    });
    for (const body of [{}, { title: " " }, { title: "x", slug: "a--b" }, { title: "x", slug: "a_b" }, { title: "x", extra: 1 }]) {
      expect(createDocSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(createDocSchema.safeParse({ title: "x", slug: "a".repeat(101) }).success).toBe(false);
    expect(createDocSchema.safeParse({ title: "x", body: "a".repeat(500_001) }).success).toBe(false);
  });

  test("update needs a version and something to change", () => {
    expect(updateDocSchema.parse({ body: "", version: 3 })).toEqual({ body: "", version: 3 });
    expect(updateDocSchema.safeParse({ version: 3 }).success).toBe(false);
    expect(updateDocSchema.safeParse({ title: "x" }).success).toBe(false);
    expect(updateDocSchema.safeParse({ title: "x", version: 1, parent_id: null }).success).toBe(false);
  });

  test("move takes a parent (null for the top level, left out to stay) and a version", () => {
    expect(moveDocSchema.parse({ version: 1 })).toEqual({ version: 1 });
    expect(moveDocSchema.parse({ parent_id: null, version: 1 })).toEqual({ parent_id: null, version: 1 });
    expect(moveDocSchema.safeParse({ parent_id: "BOT:intro" }).success).toBe(false);
  });
});
