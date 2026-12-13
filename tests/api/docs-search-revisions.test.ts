// Doc search, revisions and images (BOT-41). Docs are created straight through the test
// users' Supabase clients (RLS applies), since the docs CRUD routes live elsewhere.
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import * as attachmentRoute from "@/app/api/v1/attachments/[id]/route";
import * as docAttachments from "@/app/api/v1/docs/[id]/attachments/route";
import * as revisionRestore from "@/app/api/v1/docs/[id]/revisions/[version]/restore/route";
import * as revisionRoute from "@/app/api/v1/docs/[id]/revisions/[version]/route";
import * as revisionsRoute from "@/app/api/v1/docs/[id]/revisions/route";
import * as docSearch from "@/app/api/v1/projects/[id]/docs/search/route";
import * as projects from "@/app/api/v1/projects/route";
import type { TablesInsert } from "@/lib/supabase/database.types";
import { adminClient, call, createTestUser, deleteTestUsers, type TestUser } from "./harness";

let alice: TestUser;
let bob: TestUser; // a member of alice's project
let outsider: TestUser;
let projectId: string;
const PROJECT = "DOCS";

type Doc = { id: string; version: number };

async function createDoc(fields: { title: string; body?: string; parent_id?: string }, user = alice) {
  const { data, error } = await user.db
    .from("doc")
    // The slug is generated from the title by a trigger.
    .insert({ project_id: projectId, position: "a0", ...fields } as TablesInsert<"doc">)
    .select("id, version")
    .single();
  if (error) throw error;
  return data as Doc;
}

async function editDoc(id: string, changes: { title?: string; body?: string; archived_at?: string }, user = alice) {
  const { data, error } = await user.db.from("doc").update(changes).eq("id", id).select("id, version").single();
  if (error) throw error;
  return data as Doc;
}

const search = (q: string, token = alice.token, extra = "") =>
  call(docSearch.GET, { path: `/api/v1/projects/${PROJECT}/docs/search?q=${encodeURIComponent(q)}${extra}`, params: { id: PROJECT }, token });

beforeAll(async () => {
  [alice, bob, outsider] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  vi.stubEnv("ALLOWED_EMAILS", [alice, bob, outsider].map((u) => u.email).join(","));

  const res = await call(projects.POST, { method: "POST", token: alice.token, body: { name: "Docs tests", key: "docs" } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  projectId = res.body.data.id;
  const { error } = await adminClient().from("project_member").insert({ project_id: projectId, user_id: bob.id, role: "member" });
  if (error) throw error;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await deleteTestUsers([alice, bob, outsider].filter(Boolean).map((u) => u.id));
});

describe("doc search", () => {
  let titleMatch: Doc;
  let bodyMatch: Doc;

  beforeAll(async () => {
    titleMatch = await createDoc({ title: "Zebrafish guide", body: "How we look after the tank." });
    bodyMatch = await createDoc({
      title: "Weekly notes",
      body: `${"Some unrelated words to push the match along. ".repeat(4)}We feed the **zebrafish** on Fridays.`,
    });
    await createDoc({ title: "Lunch", body: "Nothing about fish here." });
    const archivedParent = await createDoc({ title: "Old zebrafish plans", body: "" });
    await createDoc({ title: "Zebrafish child page", body: "", parent_id: archivedParent.id });
    await editDoc(archivedParent.id, { archived_at: new Date().toISOString() });
  });

  test("finds title and body matches, title first, with a plain-text snippet", async () => {
    const res = await search("zebrafish");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.map((d: Doc) => d.id)).toEqual([titleMatch.id, bodyMatch.id]);
    expect(res.body.next_cursor).toBeNull();

    const hit = res.body.data[1];
    expect(hit).toMatchObject({ ref: expect.stringMatching(/^DOCS:/), title: "Weekly notes" });
    expect(hit).not.toHaveProperty("body");
    expect(hit.snippet).not.toMatch(/[*<>]/);
    expect(hit.highlights.map(([s, e]: [number, number]) => hit.snippet.slice(s, e))).toEqual(["zebrafish"]);
  });

  test("leaves out archived docs and pages under them, and honours web search syntax", async () => {
    expect((await search("plans")).body.data).toEqual([]);
    expect((await search("child page")).body.data).toEqual([]);
    expect((await search("zebrafish -tank")).body.data.map((d: Doc) => d.id)).toEqual([bodyMatch.id]);
    expect((await search('"feed the zebrafish"')).body.data.map((d: Doc) => d.id)).toEqual([bodyMatch.id]);
  });

  test("pages with a cursor", async () => {
    const first = await search("zebrafish", alice.token, "&limit=1");
    expect(first.body.data.map((d: Doc) => d.id)).toEqual([titleMatch.id]);
    expect(first.body.next_cursor).toEqual(expect.any(String));
    const second = await search("zebrafish", alice.token, `&limit=1&cursor=${first.body.next_cursor}`);
    expect(second.body.data.map((d: Doc) => d.id)).toEqual([bodyMatch.id]);
    expect(second.body.next_cursor).toBeNull();
  });

  test("members see results; non-members get a 404; an empty query is a 400", async () => {
    expect((await search("zebrafish", bob.token)).body.data).toHaveLength(2);
    expect((await search("zebrafish", outsider.token)).status).toBe(404);
    expect((await search("  ")).status).toBe(400);
  });
});

describe("doc revisions", () => {
  let doc: Doc;

  beforeAll(async () => {
    // Edits by the same author within 5 minutes fold into one revision, so alternate authors.
    doc = await createDoc({ title: "Runbook", body: "First body" });
    await editDoc(doc.id, { body: "Second body" }, bob);
    doc = await editDoc(doc.id, { title: "Runbook v3", body: "Third body" }, alice);
  });

  test("lists revisions newest first, without bodies, and pages", async () => {
    const res = await call(revisionsRoute.GET, { params: { id: doc.id }, token: alice.token });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.map((r: { version: number }) => r.version)).toEqual([3, 2, 1]);
    expect(res.body.data[0]).not.toHaveProperty("body");
    expect(res.body.data[0]).toMatchObject({ doc_id: doc.id, title: "Runbook v3", author: { type: "user", id: alice.id } });
    expect(res.body.data[1].author).toMatchObject({ type: "user", id: bob.id });

    const first = await call(revisionsRoute.GET, { path: "/api/v1/docs/x/revisions?limit=2", params: { id: doc.id }, token: alice.token });
    expect(first.body.data.map((r: { version: number }) => r.version)).toEqual([3, 2]);
    const second = await call(revisionsRoute.GET, {
      path: `/api/v1/docs/x/revisions?limit=2&cursor=${first.body.next_cursor}`,
      params: { id: doc.id },
      token: alice.token,
    });
    expect(second.body.data.map((r: { version: number }) => r.version)).toEqual([1]);
    expect(second.body.next_cursor).toBeNull();
  });

  test("gets one revision with its body, by UUID or KEY:slug", async () => {
    const res = await call(revisionRoute.GET, { params: { id: "DOCS:runbook", version: "1" }, token: alice.token });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ version: 1, title: "Runbook", body: "First body" });
    expect((await call(revisionRoute.GET, { params: { id: doc.id, version: "99" }, token: alice.token })).status).toBe(404);
    expect((await call(revisionRoute.GET, { params: { id: doc.id, version: "abc" }, token: alice.token })).status).toBe(400);
  });

  test("non-members get a 404", async () => {
    expect((await call(revisionsRoute.GET, { params: { id: doc.id }, token: outsider.token })).status).toBe(404);
    expect((await call(revisionRoute.GET, { params: { id: doc.id, version: "1" }, token: outsider.token })).status).toBe(404);
  });

  test("restore puts an old title and body back as a new revision, behind the version check", async () => {
    const restore = (version: number, revision = "1", token = bob.token) =>
      call(revisionRestore.POST, { method: "POST", params: { id: doc.id, version: revision }, token, body: { version } });

    expect((await restore(doc.version, "1", outsider.token)).status).toBe(404);
    const stale = await restore(doc.version - 1);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("conflict");
    expect((await restore(doc.version, "99")).status).toBe(404);

    const res = await restore(doc.version);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ id: doc.id, title: "Runbook", body: "First body", version: doc.version + 1 });
    expect(res.body.data.updated_by).toMatchObject({ type: "user", id: bob.id });

    const list = await call(revisionsRoute.GET, { params: { id: doc.id }, token: alice.token });
    expect(list.body.data[0]).toMatchObject({ version: doc.version + 1, title: "Runbook", author: { id: bob.id } });

    // Restoring again with the version it replaced is now stale.
    expect((await restore(doc.version)).status).toBe(409);
  });

  test("an archived doc can't be restored into", async () => {
    const archived = await createDoc({ title: "Archived runbook", body: "x" });
    const after = await editDoc(archived.id, { archived_at: new Date().toISOString() });
    const res = await call(revisionRestore.POST, {
      method: "POST",
      params: { id: archived.id, version: "1" },
      token: alice.token,
      body: { version: after.version },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("archived");
  });
});

describe("doc images", () => {
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const uploaded: string[] = [];

  afterAll(async () => {
    // Deleting the test users doesn't remove Storage files.
    if (uploaded.length) await adminClient().storage.from("attachments").remove(uploaded);
  });

  const start = (docId: string, token = alice.token) =>
    call(docAttachments.POST, {
      method: "POST",
      params: { id: docId },
      token,
      body: { file_name: "diagram.jpg", content_type: "image/jpeg", size: JPEG.length },
    });

  test("an image uploads to a doc and is served to project members only", async () => {
    const doc = await createDoc({ title: "With a diagram" });
    const res = await start(doc.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const attachment = res.body.data;
    uploaded.push(`${projectId}/${attachment.id}`);
    expect(attachment).toMatchObject({
      doc_id: doc.id,
      task_id: null,
      url: `/api/v1/attachments/${attachment.id}`,
      markdown: `![diagram.jpg](/api/v1/attachments/${attachment.id})`,
    });

    const put = await fetch(res.body.upload_url, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: JPEG });
    expect(put.status, await put.clone().text()).toBe(200);

    for (const user of [alice, bob]) {
      const read = await call(attachmentRoute.GET, { params: { id: attachment.id }, token: user.token });
      expect(read.status).toBe(302);
      const image = await fetch(read.headers.get("location")!);
      expect(new Uint8Array(await image.arrayBuffer())).toEqual(JPEG);
    }
    expect((await call(attachmentRoute.GET, { params: { id: attachment.id }, token: outsider.token })).status).toBe(404);
  });

  test("non-members can't upload, and archived docs don't take images", async () => {
    const doc = await createDoc({ title: "Private doc" });
    expect((await start(doc.id, outsider.token)).status).toBe(404);
    await editDoc(doc.id, { archived_at: new Date().toISOString() });
    expect((await start(doc.id)).status).toBe(400);
  });
});
