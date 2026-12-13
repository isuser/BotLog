/**
 * Docs REST API (BOT-42) against the Supabase project in .env.local: `pnpm test:api`.
 * Creates throwaway users and deletes them afterwards.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import * as docMove from "@/app/api/v1/docs/[id]/move/route";
import * as docRestore from "@/app/api/v1/docs/[id]/restore/route";
import * as docRoute from "@/app/api/v1/docs/[id]/route";
import * as projectDocs from "@/app/api/v1/projects/[id]/docs/route";
import * as projectExport from "@/app/api/v1/projects/[id]/export/route";
import * as projects from "@/app/api/v1/projects/route";
import * as taskAttachments from "@/app/api/v1/tasks/[id]/attachments/route";
import * as projectTasks from "@/app/api/v1/projects/[id]/tasks/route";
import { call, createTestUser, deleteTestUsers, type TestUser } from "./harness";

let alice: TestUser;
let outsider: TestUser;
const PROJECT = "DOC";

type Doc = {
  id: string;
  ref: string;
  full_ref: string;
  parent_id: string | null;
  title: string;
  slug: string;
  body?: string;
  version: number;
  archived_at: string | null;
};

const createDoc = async (fields: Record<string, unknown>, token = alice.token) => {
  const res = await call(projectDocs.POST, { method: "POST", params: { id: PROJECT }, token, body: fields });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data as Doc;
};

const tree = async (query = "") => {
  const res = await call(projectDocs.GET, { path: `/api/v1/projects/${PROJECT}/docs?${query}`, params: { id: PROJECT }, token: alice.token });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data as Doc[];
};

/** Titles of the pages under `parentId`, in tree order. */
const children = async (parentId: string | null) =>
  (await tree()).filter((d) => d.parent_id === parentId).map((d) => d.title);

const move = (doc: Doc, body: Record<string, unknown>) =>
  call(docMove.POST, { method: "POST", params: { id: doc.id }, token: alice.token, body: { version: doc.version, ...body } });

beforeAll(async () => {
  await deleteTestUsers(); // leftovers from an interrupted run
  [alice, outsider] = await Promise.all([createTestUser(), createTestUser()]);
  vi.stubEnv("ALLOWED_EMAILS", `${alice.email},${outsider.email}`);
  const res = await call(projects.POST, { method: "POST", token: alice.token, body: { name: "Docs tests", key: "doc" } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await deleteTestUsers([alice, outsider].filter(Boolean).map((u) => u.id));
});

describe("docs", () => {
  test("are created with a slug from the title (numbered when taken) and read by UUID or KEY:slug", async () => {
    const a = await createDoc({ title: "Getting Started!", body: "# Hello" });
    expect(a).toMatchObject({ slug: "getting-started", ref: "DOC:getting-started", version: 1, parent_id: null, body: "# Hello" });
    expect(a.full_ref).toMatch(/^[a-z0-9-]+\/DOC:getting-started$/);
    const b = await createDoc({ title: "Getting started" });
    expect(b.slug).toBe("getting-started-2");

    const byRef = await call(docRoute.GET, { params: { id: "doc:getting-started" }, token: alice.token });
    expect(byRef.status).toBe(200);
    expect(byRef.body.data).toMatchObject({ id: a.id, body: "# Hello", created_by: { type: "user", id: alice.id } });
    const byFull = await call(docRoute.GET, { params: { id: encodeURIComponent(a.full_ref) }, token: alice.token });
    expect(byFull.body.data.id).toBe(a.id);
    const byId = await call(docRoute.GET, { params: { id: a.id }, token: alice.token });
    expect(byId.body.data.ref).toBe(a.ref);

    expect((await call(docRoute.GET, { params: { id: "DOC:nope" }, token: alice.token })).status).toBe(404);
    expect((await call(docRoute.GET, { params: { id: "nonsense" }, token: alice.token })).status).toBe(400);
  });

  test("a chosen slug that's taken is a 409 with a clear message", async () => {
    await createDoc({ title: "Chosen", slug: "chosen" });
    const res = await call(projectDocs.POST, { method: "POST", params: { id: PROJECT }, token: alice.token, body: { title: "Other", slug: "Chosen" } });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: "already_exists", message: "A doc with this slug already exists in this project." });
    const bad = await call(projectDocs.POST, { method: "POST", params: { id: PROJECT }, token: alice.token, body: { title: "x", slug: "no spaces" } });
    expect(bad.status).toBe(400);
  });

  test("updates need the current version; stale ones get 409, missing ones 404", async () => {
    const doc = await createDoc({ title: "Versioned", body: "v1" });
    const ok = await call(docRoute.PATCH, { method: "PATCH", params: { id: doc.ref }, token: alice.token, body: { body: "v2", title: "Versioned 2", version: 1 } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data).toMatchObject({ body: "v2", title: "Versioned 2", slug: "versioned", version: 2, updated_by: { type: "user", id: alice.id } });

    const stale = await call(docRoute.PATCH, { method: "PATCH", params: { id: doc.id }, token: alice.token, body: { body: "lost", version: 1 } });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("conflict");
    expect(stale.body.error.message).toMatch(/re-read the doc/i);

    const renamed = await call(docRoute.PATCH, { method: "PATCH", params: { id: doc.id }, token: alice.token, body: { slug: "renamed", version: 2 } });
    expect(renamed.body.data.ref).toBe("DOC:renamed");
    expect((await call(docRoute.GET, { params: { id: "DOC:renamed" }, token: alice.token })).body.data.id).toBe(doc.id);

    const missing = await call(docRoute.PATCH, { method: "PATCH", params: { id: crypto.randomUUID() }, token: alice.token, body: { body: "x", version: 1 } });
    expect(missing.status).toBe(404);
    const empty = await call(docRoute.PATCH, { method: "PATCH", params: { id: doc.id }, token: alice.token, body: { version: 3 } });
    expect(empty.status).toBe(400);
  });

  test("new pages go last among their siblings unless placed; moves reorder and reparent", async () => {
    const parent = await createDoc({ title: "Guide" });
    const c1 = await createDoc({ title: "One", parent_id: parent.ref });
    const c3 = await createDoc({ title: "Three", parent_id: parent.id });
    const c2 = await createDoc({ title: "Two", parent_id: parent.id, after_id: c1.id });
    const c0 = await createDoc({ title: "Zero", parent_id: parent.id, before_id: c1.ref });
    expect(await children(parent.id)).toEqual(["Zero", "One", "Two", "Three"]);

    // Three between Zero and One.
    const between = await move(c3, { after_id: c0.id, before_id: c1.id });
    expect(between.status, JSON.stringify(between.body)).toBe(200);
    expect(await children(parent.id)).toEqual(["Zero", "Three", "One", "Two"]);

    // Two to the top level, last; then under One.
    const top = await move(c2, { parent_id: null });
    expect(top.body.data.parent_id).toBeNull();
    expect((await children(null)).at(-1)).toBe("Two");
    const under = await move(top.body.data, { parent_id: c1.ref });
    expect(under.body.data.parent_id).toBe(c1.id);
    expect(await children(c1.id)).toEqual(["Two"]);

    // Neighbours must be siblings under the target parent.
    const wrong = await move(c0, { after_id: under.body.data.id });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/same parent/);

    // A stale version is a 409.
    expect((await move(c0, { version: c0.version + 5 })).status).toBe(409);
  });

  test("a page can't move under itself or a page below it", async () => {
    const a = await createDoc({ title: "Cycle A" });
    const b = await createDoc({ title: "Cycle B", parent_id: a.id });
    const c = await createDoc({ title: "Cycle C", parent_id: b.id });

    const self = await move(a, { parent_id: a.id });
    expect(self.status).toBe(400);
    expect(self.body.error.message).toBe("A page can't move under itself.");
    const below = await move(a, { parent_id: c.id });
    expect(below.status).toBe(400);
    expect(below.body.error.message).toBe("A page can't move under itself.");
  });

  test("archived pages hide their subtree, can't be edited, take no children and can be restored", async () => {
    const parent = await createDoc({ title: "Old section" });
    const child = await createDoc({ title: "Old child", parent_id: parent.id });
    const grandchild = await createDoc({ title: "Old grandchild", parent_id: child.id });

    const archived = await call(docRoute.DELETE, { method: "DELETE", params: { id: parent.ref }, token: alice.token });
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(archived.body.data.archived_at).not.toBeNull();

    const titles = (await tree()).map((d) => d.title);
    expect(titles).not.toContain("Old section");
    expect(titles).not.toContain("Old child");
    expect(titles).not.toContain("Old grandchild");
    const all = await tree("archived=true");
    expect(all.map((d) => d.title)).toEqual(expect.arrayContaining(["Old section", "Old child", "Old grandchild"]));
    expect(all.find((d) => d.id === child.id)?.archived_at).toBeNull();
    expect(all[0]).not.toHaveProperty("body");

    // Still readable; not editable; no new children; children can't be restored past it.
    expect((await call(docRoute.GET, { params: { id: parent.id }, token: alice.token })).body.data.archived_at).not.toBeNull();
    const edit = await call(docRoute.PATCH, { method: "PATCH", params: { id: parent.id }, token: alice.token, body: { title: "x", version: archived.body.data.version } });
    expect(edit.body.error.code).toBe("archived");
    const moveArchived = await move(archived.body.data, {});
    expect(moveArchived.body.error.code).toBe("archived");
    const newChild = await call(projectDocs.POST, { method: "POST", params: { id: PROJECT }, token: alice.token, body: { title: "x", parent_id: parent.id } });
    expect(newChild.status).toBe(400);
    expect(newChild.body.error.message).toMatch(/archived/);
    const other = await createDoc({ title: "Elsewhere" });
    const moveUnder = await move(other, { parent_id: parent.id });
    expect(moveUnder.status).toBe(400);
    expect(moveUnder.body.error.message).toMatch(/archived/);

    await call(docRoute.DELETE, { method: "DELETE", params: { id: child.id }, token: alice.token });
    const blocked = await call(docRestore.POST, { method: "POST", params: { id: child.id }, token: alice.token });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.message).toMatch(/Restore the parent first/);

    const restored = await call(docRestore.POST, { method: "POST", params: { id: parent.id }, token: alice.token });
    expect(restored.body.data.archived_at).toBeNull();
    const back = (await tree()).map((d) => d.title);
    expect(back).toContain("Old section");
    expect(back).not.toContain("Old child"); // archived on its own
    expect(back).not.toContain("Old grandchild");
    await call(docRestore.POST, { method: "POST", params: { id: child.id }, token: alice.token });
    expect((await tree()).map((d) => d.id)).toEqual(expect.arrayContaining([child.id, grandchild.id]));
  });

  test("the tree is ordered by parent, then position, and returned whole", async () => {
    const res = await call(projectDocs.GET, { params: { id: PROJECT }, token: alice.token });
    expect(res.body).toMatchObject({ truncated: false });
    const docs = res.body.data as (Doc & { position: string })[];
    const firstChild = docs.findIndex((d) => d.parent_id !== null);
    expect(docs.slice(firstChild).every((d) => d.parent_id !== null)).toBe(true);
    expect((await call(projectDocs.GET, { path: "/api/v1/projects/DOC/docs?archived=maybe", params: { id: PROJECT }, token: alice.token })).status).toBe(400);
  });

  test("parents and neighbours from another project are rejected", async () => {
    const res = await call(projects.POST, { method: "POST", token: alice.token, body: { name: "Other docs", key: "odc" } });
    expect(res.status).toBe(201);
    const foreign = await call(projectDocs.POST, { method: "POST", params: { id: "ODC" }, token: alice.token, body: { title: "Foreign" } });
    expect(foreign.status).toBe(201);
    const bad = await call(projectDocs.POST, { method: "POST", params: { id: PROJECT }, token: alice.token, body: { title: "x", parent_id: foreign.body.data.id } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/same project/);
    const badNeighbour = await call(projectDocs.POST, { method: "POST", params: { id: PROJECT }, token: alice.token, body: { title: "x", after_id: "ODC:foreign" } });
    expect(badNeighbour.status).toBe(400);
  });

  test("people outside the project see and change nothing", async () => {
    const doc = await createDoc({ title: "Private page", body: "secret" });
    const opts = { token: outsider.token };
    expect((await call(projectDocs.GET, { params: { id: PROJECT }, ...opts })).status).toBe(404);
    expect((await call(projectDocs.POST, { method: "POST", params: { id: PROJECT }, body: { title: "x" }, ...opts })).status).toBe(404);
    expect((await call(docRoute.GET, { params: { id: doc.id }, ...opts })).status).toBe(404);
    expect((await call(docRoute.PATCH, { method: "PATCH", params: { id: doc.id }, body: { body: "x", version: 1 }, ...opts })).status).toBe(404);
    expect((await call(docMove.POST, { method: "POST", params: { id: doc.id }, body: { version: 1 }, ...opts })).status).toBe(404);
    expect((await call(docRoute.DELETE, { method: "DELETE", params: { id: doc.id }, ...opts })).status).toBe(404);
    expect((await call(docRestore.POST, { method: "POST", params: { id: doc.id }, ...opts })).status).toBe(404);
    expect((await call(docRoute.GET, { params: { id: doc.id }, token: alice.token })).body.data.body).toBe("secret");
  });

  test("are in the project export with their bodies; attachments carry doc_id", async () => {
    const doc = await createDoc({ title: "Exported page", body: "Exported **body**" });
    await call(docRoute.DELETE, { method: "DELETE", params: { id: (await createDoc({ title: "Archived page" })).id }, token: alice.token });
    const task = (await call(projectTasks.POST, { method: "POST", params: { id: PROJECT }, token: alice.token, body: { title: "With image" } })).body.data;
    const image = await call(taskAttachments.POST, {
      method: "POST", params: { id: task.id }, token: alice.token, body: { file_name: "a.jpg", content_type: "image/jpeg", size: 8 },
    });
    expect(image.status, JSON.stringify(image.body)).toBe(201);
    expect(image.body.data).toMatchObject({ task_id: task.id, doc_id: null });

    const res = await call(projectExport.GET, { params: { id: PROJECT }, token: alice.token });
    expect(res.status).toBe(200);
    expect(res.body.docs.find((d: Doc) => d.id === doc.id)).toMatchObject({ ref: doc.ref, slug: doc.slug, body: "Exported **body**", parent_id: null });
    expect(res.body.docs.some((d: Doc) => d.title === "Archived page" && d.archived_at)).toBe(true);
    expect(res.body.docs[0]).not.toHaveProperty("search");
    expect(res.body.attachments.find((a: { id: string }) => a.id === image.body.data.id)).toMatchObject({ task_id: task.id, doc_id: null });
  });
});
