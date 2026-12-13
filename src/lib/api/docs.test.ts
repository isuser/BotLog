import { describe, expect, test } from "vitest";
import { parseDocRef } from "./docs";

describe("parseDocRef", () => {
  test("reads UUIDs and KEY:slug references, with an optional handle", () => {
    expect(parseDocRef("6FA15221-F41E-447E-BE12-2736E679D773")).toEqual({ id: "6fa15221-f41e-447e-be12-2736e679d773" });
    expect(parseDocRef("bot:getting-started")).toEqual({ key: "BOT", slug: "getting-started" });
    expect(parseDocRef("Ana/BOT:api")).toEqual({ key: "BOT", slug: "api", handle: "ana" });
    expect(parseDocRef(encodeURIComponent("ana/BOT:api"))).toEqual({ key: "BOT", slug: "api", handle: "ana" });
  });

  test("rejects anything else", () => {
    for (const ref of ["BOT", "BOT-42", "BOT:", "BOT:Getting", "BOT:a--b", "BOT/slug", "TOOLONG:x"]) {
      expect(() => parseDocRef(ref), ref).toThrow(/not a doc ID/);
    }
  });
});
