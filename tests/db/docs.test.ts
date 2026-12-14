import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, test } from "vitest";
import { as, createDb, createUser, one, type Claims } from "./harness";

let db: PGlite;
let counter = 0;

beforeAll(async () => {
  db = await createDb();
}, 30_000);

const human = (sub: string): Claims => ({ sub });
const token = () => (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
const hashOf = (raw: string) => createHash("sha256").update(raw).digest("hex");

const newUser = () => createUser(db, `docs${++counter}@example.com`);

const run = (claims: Claims, sql: string, params: unknown[] = []) =>
  as(db, claims, (tx) => tx.query<Record<string, unknown>>(sql, params));
const count = (claims: Claims, sql: string, params: unknown[] = []) =>
  as(db, claims, async (tx) => (await one<{ n: number }>(tx, `select count(*)::int as n from (${sql}) x`, params)).n);

async function createAgent(sub: string): Promise<Claims> {
  return as(db, human(sub), async (tx) => {
    const agent = await one<{ id: string }>(tx, "insert into agent (name) values ('Bot') returning id");
    const key = await one<{ id: string }>(
      tx,
      "insert into api_key (agent_id, name, prefix, hash) values ($1, 'k', 'bl_abcd', $2) returning id",
      [agent.id, hashOf(token())],
    );
    return { sub, agent_id: agent.id, api_key_id: key.id };
  });
}

/** A project with an owner and a member (each with an agent) and an outsider with an agent. */
async function world() {
  const owner = await newUser();
  const member = await newUser();
  const outsider = await newUser();
  const project = await as(db, human(owner), (tx) =>
    one<{ id: string }>(tx, "insert into project (name, key) values ('Docs', 'DOC') returning id"),
  );
  const raw = token();
  await run(human(owner), "insert into project_invite (project_id, token_hash) values ($1, $2)", [project.id, hashOf(raw)]);
  await run(human(member), "select public.accept_project_invite($1)", [raw]);
  return {
    owner,
    member,
    outsider,
    projectId: project.id,
    ownerAgent: await createAgent(owner),
    memberAgent: await createAgent(member),
    outsiderAgent: await createAgent(outsider),
  };
}

type Doc = {
  id: string;
  slug: string;
  version: number;
  parent_id: string | null;
  created_by_user_id: string | null;
  created_by_agent_id: string | null;
  updated_by_user_id: string | null;
  updated_by_agent_id: string | null;
};

const DOC_COLS =
  "id, slug, version, parent_id, created_by_user_id, created_by_agent_id, updated_by_user_id, updated_by_agent_id";

async function createDoc(claims: Claims, projectId: string, fields: Record<string, unknown> = {}) {
  const values = { title: "Page", position: "a0", ...fields };
  const cols = Object.keys(values);
  return as(db, claims, (tx) =>
    one<Doc>(
      tx,
      `insert into doc (project_id, ${cols.join(", ")}) values ($1, ${cols.map((_, i) => `$${i + 2}`).join(", ")})
       returning ${DOC_COLS}`,
      [projectId, ...Object.values(values)],
    ),
  );
}

/** Updates a doc with the version check the API uses; returns the row, or null on a stale version. */
async function updateDoc(claims: Claims, id: string, version: number, set: Record<string, unknown>) {
  const cols = Object.keys(set);
  return as(db, claims, async (tx) => {
    const { rows } = await tx.query<Doc>(
      `update doc set ${cols.map((c, i) => `${c} = $${i + 3}`).join(", ")}
       where id = $1 and version = $2 returning ${DOC_COLS}`,
      [id, version, ...Object.values(set)],
    );
    return rows[0] ?? null;
  });
}

describe("access", () => {
  test("members and their agents create, read and update docs", async () => {
    const w = await world();
    for (const claims of [human(w.owner), human(w.member), w.ownerAgent, w.memberAgent]) {
      const doc = await createDoc(claims, w.projectId, { body: "# Hi" });
      expect(doc.version).toBe(1);
      const updated = await updateDoc(claims, doc.id, 1, { body: "# Hello" });
      expect(updated?.version).toBe(2);
    }
    // Each sees all four.
    for (const claims of [human(w.owner), human(w.member), w.ownerAgent, w.memberAgent]) {
      expect(await count(claims, "select id from doc where project_id = $1", [w.projectId])).toBe(4);
      expect(await count(claims, "select id from doc_revision where project_id = $1", [w.projectId])).toBe(4);
    }
  });

  test("outsiders and their agents see nothing and write nothing", async () => {
    const w = await world();
    const doc = await createDoc(human(w.member), w.projectId, { body: "secret" });
    for (const claims of [human(w.outsider), w.outsiderAgent]) {
      expect(await count(claims, "select id from doc where project_id = $1", [w.projectId])).toBe(0);
      expect(await count(claims, "select id from doc_revision where project_id = $1", [w.projectId])).toBe(0);
      expect(await count(claims, "select id from doc where search @@ to_tsquery('simple', 'secret')")).toBe(0);
      expect(await updateDoc(claims, doc.id, 1, { body: "pwned" })).toBeNull();
      await expect(createDoc(claims, w.projectId)).rejects.toThrow(/row-level security/);
    }
    expect((await one<{ body: string }>(db, "select body from doc where id = $1", [doc.id])).body).toBe("secret");
  });

  test("removed members lose access, with their agents", async () => {
    const w = await world();
    await createDoc(human(w.owner), w.projectId);
    await run(human(w.member), "delete from project_member where project_id = $1 and user_id = $2", [w.projectId, w.member]);
    for (const claims of [human(w.member), w.memberAgent]) {
      expect(await count(claims, "select id from doc where project_id = $1", [w.projectId])).toBe(0);
    }
  });

  test("clients can't delete docs, write revisions or set server-owned columns", async () => {
    const w = await world();
    const doc = await createDoc(human(w.owner), w.projectId);
    await expect(run(human(w.owner), "delete from doc where id = $1", [doc.id])).rejects.toThrow(/permission denied/);
    await expect(
      run(human(w.owner), "insert into doc_revision (doc_id, project_id, version, title, body) values ($1, $2, 9, 't', 'b')", [doc.id, w.projectId]),
    ).rejects.toThrow(/permission denied/);
    await expect(run(human(w.owner), "update doc_revision set body = 'x' where doc_id = $1", [doc.id])).rejects.toThrow(/permission denied/);
    await expect(run(human(w.owner), "delete from doc_revision where doc_id = $1", [doc.id])).rejects.toThrow(/permission denied/);
    for (const column of ["version", "created_by_user_id", "updated_by_agent_id", "project_id", "id", "created_at"]) {
      await expect(
        run(human(w.owner), `update doc set ${column} = ${column} where id = $1`, [doc.id]),
        column,
      ).rejects.toThrow(/permission denied/);
    }
    await expect(
      run(human(w.owner), "insert into doc (project_id, title, position, version) values ($1, 't', 'a0', 7)", [w.projectId]),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("authors and versions", () => {
  test("authors come from the request, for people and agents", async () => {
    const w = await world();
    const doc = await createDoc(human(w.owner), w.projectId);
    expect(doc).toMatchObject({
      created_by_user_id: w.owner, created_by_agent_id: null, updated_by_user_id: w.owner, updated_by_agent_id: null,
    });
    const byAgent = await updateDoc(w.memberAgent, doc.id, 1, { title: "Agent edit" });
    expect(byAgent).toMatchObject({
      created_by_user_id: w.owner, updated_by_user_id: null, updated_by_agent_id: w.memberAgent.agent_id,
    });
    const agentDoc = await createDoc(w.ownerAgent, w.projectId);
    expect(agentDoc).toMatchObject({ created_by_user_id: null, created_by_agent_id: w.ownerAgent.agent_id });
  });

  test("a stale version changes nothing", async () => {
    const w = await world();
    const doc = await createDoc(human(w.owner), w.projectId);
    expect(await updateDoc(human(w.owner), doc.id, 1, { body: "first" })).not.toBeNull();
    expect(await updateDoc(w.ownerAgent, doc.id, 1, { body: "second" })).toBeNull();
    expect(await one(db, "select body, version from doc where id = $1", [doc.id])).toEqual({ body: "first", version: 2 });
  });
});

describe("slugs", () => {
  test("come from the title, with a number when taken", async () => {
    const w = await world();
    const a = await createDoc(human(w.owner), w.projectId, { title: "Getting Started!" });
    const b = await createDoc(human(w.owner), w.projectId, { title: "getting started" });
    const c = await createDoc(human(w.owner), w.projectId, { title: "Getting  started" });
    const d = await createDoc(human(w.owner), w.projectId, { title: "📘" });
    const e = await createDoc(human(w.owner), w.projectId, { title: "x".repeat(200) });
    expect([a.slug, b.slug, c.slug, d.slug, e.slug]).toEqual([
      "getting-started", "getting-started-2", "getting-started-3", "page", "x".repeat(80),
    ]);
  });

  test("can be chosen, must be valid and are unique per project", async () => {
    const w = await world();
    const doc = await createDoc(human(w.owner), w.projectId, { slug: "api-guide" });
    expect(doc.slug).toBe("api-guide");
    await expect(createDoc(human(w.owner), w.projectId, { slug: "api-guide" })).rejects.toThrow(/doc_project_id_slug_key/);
    for (const slug of ["API", "a b", "-a", "a--b", "a/b", "x".repeat(101), ""]) {
      await expect(createDoc(human(w.owner), w.projectId, { slug }), slug).rejects.toThrow(/doc_slug_check/);
    }
    // The same slug is fine in another project.
    const other = await as(db, human(w.owner), (tx) =>
      one<{ id: string }>(tx, "insert into project (name, key) values ('Other', 'OTH') returning id"),
    );
    expect((await createDoc(human(w.owner), other.id, { slug: "api-guide" })).slug).toBe("api-guide");
  });
});

describe("tree", () => {
  test("a parent must be in the same project", async () => {
    const w = await world();
    const other = await as(db, human(w.owner), (tx) =>
      one<{ id: string }>(tx, "insert into project (name, key) values ('Other', 'OTH') returning id"),
    );
    const elsewhere = await createDoc(human(w.owner), other.id);
    await expect(createDoc(human(w.owner), w.projectId, { parent_id: elsewhere.id })).rejects.toThrow(/foreign key/);
  });

  test("a page can't move under itself or its descendants", async () => {
    const w = await world();
    const root = await createDoc(human(w.owner), w.projectId);
    const child = await createDoc(human(w.owner), w.projectId, { parent_id: root.id });
    const grandchild = await createDoc(human(w.owner), w.projectId, { parent_id: child.id });
    await expect(updateDoc(human(w.owner), root.id, 1, { parent_id: root.id })).rejects.toThrow(/under itself/);
    await expect(updateDoc(human(w.owner), root.id, 1, { parent_id: grandchild.id })).rejects.toThrow(/under itself/);
    await expect(updateDoc(human(w.owner), child.id, 1, { parent_id: grandchild.id })).rejects.toThrow(/under itself/);
    // Moving a grandchild to the top, or under a sibling branch, is fine.
    expect(await updateDoc(human(w.owner), grandchild.id, 1, { parent_id: null })).not.toBeNull();
    expect(await updateDoc(human(w.owner), child.id, 1, { parent_id: grandchild.id })).not.toBeNull();
  });

  test("pages can't be added or moved under an archived page", async () => {
    const w = await world();
    const archived = await createDoc(human(w.owner), w.projectId);
    await updateDoc(human(w.owner), archived.id, 1, { archived_at: new Date().toISOString() });
    await expect(createDoc(human(w.owner), w.projectId, { parent_id: archived.id })).rejects.toThrow(/parent page is archived/);
    const loose = await createDoc(human(w.owner), w.projectId);
    await expect(updateDoc(human(w.owner), loose.id, 1, { parent_id: archived.id })).rejects.toThrow(/parent page is archived/);
  });

  test("docs go with their project, revisions included", async () => {
    const w = await world();
    const root = await createDoc(human(w.owner), w.projectId);
    await createDoc(human(w.owner), w.projectId, { parent_id: root.id });
    await db.query("delete from project where id = $1", [w.projectId]);
    expect(await one(db, "select count(*)::int as n from doc where project_id = $1", [w.projectId])).toEqual({ n: 0 });
    expect(await one(db, "select count(*)::int as n from doc_revision where project_id = $1", [w.projectId])).toEqual({ n: 0 });
  });
});

describe("revisions", () => {
  test("keep each title or body change with its author, and nothing else", async () => {
    const w = await world();
    const doc = await createDoc(human(w.owner), w.projectId, { title: "One", body: "v1" });
    await updateDoc(w.memberAgent, doc.id, 1, { body: "v2" });
    await updateDoc(human(w.member), doc.id, 2, { title: "Two" });
    await updateDoc(human(w.owner), doc.id, 3, { position: "a1" });
    await updateDoc(human(w.owner), doc.id, 4, { archived_at: new Date().toISOString() });
    const { rows } = await run(
      human(w.owner),
      "select version, title, body, author_user_id, author_agent_id from doc_revision where doc_id = $1 order by version",
      [doc.id],
    );
    expect(rows).toEqual([
      { version: 1, title: "One", body: "v1", author_user_id: w.owner, author_agent_id: null },
      { version: 2, title: "One", body: "v2", author_user_id: null, author_agent_id: w.memberAgent.agent_id },
      { version: 3, title: "Two", body: "v2", author_user_id: w.member, author_agent_id: null },
    ]);
  });
});

describe("revision merging", () => {
  test("quick edits by the same author update their last revision; others add one", async () => {
    const w = await world();
    const doc = await createDoc(human(w.owner), w.projectId, { body: "v1" });
    await updateDoc(human(w.owner), doc.id, 1, { body: "v2" });
    await updateDoc(human(w.owner), doc.id, 2, { body: "v3" });
    await updateDoc(w.ownerAgent, doc.id, 3, { body: "v4" });
    await updateDoc(w.ownerAgent, doc.id, 4, { body: "v5" });
    // After 5 minutes the same author starts a new revision.
    await db.query("update doc_revision set created_at = now() - interval '6 minutes' where doc_id = $1", [doc.id]);
    await updateDoc(w.ownerAgent, doc.id, 5, { body: "v6" });
    const { rows } = await run(
      human(w.owner),
      "select version, body, author_agent_id from doc_revision where doc_id = $1 order by version",
      [doc.id],
    );
    expect(rows).toEqual([
      { version: 3, body: "v3", author_agent_id: null },
      { version: 5, body: "v5", author_agent_id: w.ownerAgent.agent_id },
      { version: 6, body: "v6", author_agent_id: w.ownerAgent.agent_id },
    ]);
  });
});

describe("restoring revisions", () => {
  /** restore_doc_revision as the caller: the doc's new version, or null when nothing was written. */
  const restore = (claims: Claims, id: string, revision: number, version: number) =>
    as(db, claims, async (tx) =>
      (await one<{ v: number | null }>(tx, "select public.restore_doc_revision($1, $2, $3) as v", [id, revision, version])).v,
    );
  const revisions = (claims: Claims, id: string) =>
    run(
      claims,
      "select version, body, author_user_id, author_agent_id from doc_revision where doc_id = $1 order by version",
      [id],
    ).then((r) => r.rows);
  /** A doc with an old revision (v1, by someone else) and the owner's fresh edit (v2). */
  async function edited(w: Awaited<ReturnType<typeof world>>) {
    const doc = await createDoc(human(w.member), w.projectId, { title: "Old", body: "v1" });
    await updateDoc(human(w.owner), doc.id, 1, { title: "New", body: "v2" });
    return doc;
  }

  test("right after your own edit, the restore adds a revision and keeps the edit's", async () => {
    const w = await world();
    const doc = await edited(w);
    expect(await restore(human(w.owner), doc.id, 1, 2)).toBe(3);
    const { rows } = await run(human(w.owner), "select title, body, version from doc where id = $1", [doc.id]);
    expect(rows[0]).toEqual({ title: "Old", body: "v1", version: 3 });
    expect(await revisions(human(w.owner), doc.id)).toEqual([
      { version: 1, body: "v1", author_user_id: w.member, author_agent_id: null },
      { version: 2, body: "v2", author_user_id: w.owner, author_agent_id: null },
      { version: 3, body: "v1", author_user_id: w.owner, author_agent_id: null },
    ]);
  });

  test("the mark ends with the restore: plain edits after it still merge", async () => {
    const w = await world();
    const doc = await edited(w);
    await as(db, human(w.owner), async (tx) => {
      await tx.query("select public.restore_doc_revision($1, 1, 2)", [doc.id]);
      await tx.query("update doc set body = 'v4' where id = $1", [doc.id]);
    });
    await updateDoc(human(w.owner), doc.id, 4, { body: "v5" });
    expect((await revisions(human(w.owner), doc.id)).map((r) => [r.version, r.body])).toEqual([
      [1, "v1"],
      [2, "v2"],
      [5, "v5"],
    ]);
  });

  test("a stale version, an archived doc or a missing revision writes nothing", async () => {
    const w = await world();
    const doc = await edited(w);
    expect(await restore(human(w.owner), doc.id, 1, 1)).toBeNull();
    expect(await restore(human(w.owner), doc.id, 9, 2)).toBeNull();
    await updateDoc(human(w.owner), doc.id, 2, { archived_at: new Date().toISOString() });
    expect(await restore(human(w.owner), doc.id, 1, 3)).toBeNull();
    expect((await revisions(human(w.owner), doc.id)).map((r) => r.version)).toEqual([1, 2]);
  });

  test("outsiders and their agents can't restore, and anon can't call it", async () => {
    const w = await world();
    const doc = await edited(w);
    expect(await restore(human(w.outsider), doc.id, 1, 2)).toBeNull();
    expect(await restore(w.outsiderAgent, doc.id, 1, 2)).toBeNull();
    const { rows } = await run(human(w.owner), "select body, version from doc where id = $1", [doc.id]);
    expect(rows[0]).toEqual({ body: "v2", version: 2 });
    const { rows: grants } = await db.query<{ anon: boolean; authed: boolean }>(
      `select has_function_privilege('anon', 'public.restore_doc_revision(uuid, integer, integer)', 'execute') as anon,
              has_function_privilege('authenticated', 'public.restore_doc_revision(uuid, integer, integer)', 'execute') as authed`,
    );
    expect(grants[0]).toEqual({ anon: false, authed: true });
  });

  test("an agent's restore is recorded as the agent's, right after its own edit too", async () => {
    const w = await world();
    const doc = await createDoc(human(w.owner), w.projectId, { body: "v1" });
    await updateDoc(w.memberAgent, doc.id, 1, { body: "v2" });
    expect(await restore(w.memberAgent, doc.id, 1, 2)).toBe(3);
    const { rows } = await run(
      human(w.owner),
      "select updated_by_user_id, updated_by_agent_id from doc where id = $1",
      [doc.id],
    );
    expect(rows[0]).toEqual({ updated_by_user_id: null, updated_by_agent_id: w.memberAgent.agent_id });
    expect(await revisions(human(w.owner), doc.id)).toEqual([
      { version: 1, body: "v1", author_user_id: w.owner, author_agent_id: null },
      { version: 2, body: "v2", author_user_id: null, author_agent_id: w.memberAgent.agent_id },
      { version: 3, body: "v1", author_user_id: null, author_agent_id: w.memberAgent.agent_id },
    ]);
  });
});

describe("activity log", () => {
  test("records creates, edits, moves and archiving without the body text", async () => {
    const w = await world();
    const parent = await createDoc(human(w.owner), w.projectId, { title: "Parent" });
    const doc = await createDoc(w.ownerAgent, w.projectId, { title: "Doc", body: "secret text" });
    await updateDoc(human(w.owner), doc.id, 1, { body: "more secret text", title: "Doc 2" });
    await updateDoc(human(w.owner), doc.id, 2, { position: "a5" });
    await updateDoc(human(w.owner), doc.id, 3, { parent_id: parent.id, position: "a0" });
    await updateDoc(human(w.owner), doc.id, 4, { archived_at: new Date().toISOString() });
    await updateDoc(human(w.owner), doc.id, 5, { archived_at: null });

    const { rows } = await run(
      human(w.member),
      "select action, actor_type, changes from activity_log where entity_type = 'doc' and entity_id = $1 order by seq",
      [doc.id],
    );
    expect(rows.map((r) => r.action)).toEqual(["created", "updated", "moved", "archived", "restored"]);
    expect(rows[0]).toMatchObject({ actor_type: "ai", changes: { title: "Doc", slug: "doc", parent_id: null } });
    expect(rows[1].changes).toEqual({
      title: { from: "Doc", to: "Doc 2" },
      body: { from_version: 1, to_version: 2 },
    });
    expect(rows[2].changes).toMatchObject({ parent_id: { from: null, to: parent.id } });
    expect(JSON.stringify(rows)).not.toContain("secret");
  });
});

describe("search", () => {
  test("matches titles and bodies, titles first", async () => {
    const w = await world();
    const inBody = await createDoc(human(w.owner), w.projectId, { title: "Setup", body: "Configure the deploy webhook." });
    const inTitle = await createDoc(human(w.owner), w.projectId, { title: "Deploy guide", body: "Steps." });
    await createDoc(human(w.owner), w.projectId, { title: "Other", body: "Nothing here." });
    const { rows } = await run(
      human(w.member),
      `select id from doc where project_id = $1 and search @@ websearch_to_tsquery('simple', 'deploy')
       order by ts_rank(search, websearch_to_tsquery('simple', 'deploy')) desc`,
      [w.projectId],
    );
    expect(rows.map((r) => r.id)).toEqual([inTitle.id, inBody.id]);
  });

  test("bodies are limited to 500k characters", async () => {
    const w = await world();
    const big = Array.from({ length: 50_000 }, (_, i) => `word${i}`).join(" ").slice(0, 500_000);
    const doc = await createDoc(human(w.owner), w.projectId, { body: big });
    expect(doc.version).toBe(1);
    await expect(createDoc(human(w.owner), w.projectId, { body: "x".repeat(500_001) })).rejects.toThrow(/doc_body_check/);
  });
});

describe("attachments on docs", () => {
  const addImage = (claims: Claims, owner: { task_id?: string; doc_id?: string }) =>
    as(db, claims, (tx) =>
      one<{ id: string; project_id: string; doc_id: string | null; uploader_agent_id: string | null }>(
        tx,
        `insert into attachment (task_id, doc_id, file_name, content_type, size)
         values ($1, $2, 'x.jpg', 'image/jpeg', 1) returning id, project_id, doc_id, uploader_agent_id`,
        [owner.task_id ?? null, owner.doc_id ?? null],
      ),
    );

  test("belong to exactly one task or doc, in the doc's project", async () => {
    const w = await world();
    const doc = await createDoc(human(w.member), w.projectId);
    const image = await addImage(w.memberAgent, { doc_id: doc.id });
    expect(image).toMatchObject({ project_id: w.projectId, doc_id: doc.id, uploader_agent_id: w.memberAgent.agent_id });

    const task = await as(db, human(w.member), (tx) =>
      one<{ id: string }>(tx, "insert into task (project_id, title, position) values ($1, 't', 'a0') returning id", [w.projectId]),
    );
    await expect(addImage(human(w.member), { task_id: task.id, doc_id: doc.id })).rejects.toThrow(/exactly one task or doc/);
    await expect(addImage(human(w.member), {})).rejects.toThrow(/exactly one task or doc/);
    for (const claims of [human(w.outsider), w.outsiderAgent]) {
      await expect(addImage(claims, { doc_id: doc.id })).rejects.toThrow(/doc not found|row-level security/);
    }
  });

  const orphanIds = () =>
    db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      return (await tx.query<{ attachment_id: string | null }>("select * from attachment_orphans()")).rows.map(
        (o) => o.attachment_id,
      );
    });

  test("doc links keep only their own project's images, and revisions only for 30 days", async () => {
    const w = await world();
    const other = await as(db, human(w.outsider), (tx) =>
      one<{ id: string }>(tx, "insert into project (name, key) values ('Other', 'OTH') returning id"),
    );
    const foreignDoc = await createDoc(human(w.outsider), other.id);
    const doc = await createDoc(human(w.owner), w.projectId);
    const image = await addImage(human(w.owner), { doc_id: doc.id });
    // Someone in another project pastes the link into their doc.
    await updateDoc(human(w.outsider), foreignDoc.id, 1, { body: `![x](/api/v1/attachments/${image.id})` });
    await db.query("update attachment set created_at = now() - interval '2 days' where id = $1", [image.id]);
    expect(await orphanIds()).toContain(image.id);

    // In an old revision of its own doc it counts for 30 days.
    await updateDoc(human(w.owner), doc.id, 1, { body: `![x](/api/v1/attachments/${image.id})` });
    await db.query("update doc_revision set created_at = now() - interval '10 minutes' where doc_id = $1", [doc.id]);
    await updateDoc(human(w.owner), doc.id, 2, { body: "removed" });
    expect(await orphanIds()).not.toContain(image.id);
    await db.query("update doc_revision set created_at = now() - interval '31 days' where doc_id = $1", [doc.id]);
    expect(await orphanIds()).toContain(image.id);
  });

  test("links in doc bodies and revisions keep images out of the orphan cleanup", async () => {
    const w = await world();
    const doc = await createDoc(human(w.owner), w.projectId);
    const inBody = await addImage(human(w.owner), { doc_id: doc.id });
    const inOldRevision = await addImage(human(w.owner), { doc_id: doc.id });
    const unlinked = await addImage(human(w.owner), { doc_id: doc.id });
    await updateDoc(human(w.owner), doc.id, 1, { body: `![a](/api/v1/attachments/${inOldRevision.id})` });
    // Older than 5 minutes, so the next edit keeps this revision.
    await db.query("update doc_revision set created_at = now() - interval '10 minutes' where doc_id = $1", [doc.id]);
    await updateDoc(human(w.owner), doc.id, 2, { body: `![b](/api/v1/attachments/${inBody.id})` });
    await db.query("update attachment set created_at = now() - interval '2 days' where doc_id = $1", [doc.id]);

    const orphans = await db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      return (await tx.query<{ attachment_id: string | null }>("select * from attachment_orphans()")).rows;
    });
    const ids = orphans.map((o) => o.attachment_id);
    expect(ids).toContain(unlinked.id);
    expect(ids).not.toContain(inBody.id);
    expect(ids).not.toContain(inOldRevision.id);
  });
});

describe("deleting authors", () => {
  test("a member and their agent who wrote docs can be deleted; the docs stay, unchanged", async () => {
    const w = await world();
    const byMember = await createDoc(human(w.member), w.projectId, { title: "By member", body: "x" });
    const byAgent = await createDoc(w.memberAgent, w.projectId, { title: "By agent", body: "y" });
    // The owner edits the member's doc, so it has a creator and an editor who differ.
    await updateDoc(human(w.owner), byMember.id, byMember.version, { body: "x2" });
    const before = await count(human(w.owner), "select 1 from activity_log where entity_type = 'doc'");

    await db.query("delete from agent where id = $1", [w.memberAgent.agent_id]);
    await db.query("delete from auth.users where id = $1", [w.member]);

    const rows = await run(human(w.owner), `select ${DOC_COLS} from doc where id = any($1) order by title`, [[byAgent.id, byMember.id]]);
    expect(rows.rows).toEqual([
      { ...byAgent, created_by_agent_id: null, updated_by_agent_id: null },
      { ...byMember, version: byMember.version + 1, created_by_user_id: null, updated_by_user_id: w.owner },
    ]);
    expect(await count(human(w.owner), "select 1 from activity_log where entity_type = 'doc'")).toBe(before);
    const authors = await run(human(w.owner), "select author_user_id, author_agent_id from doc_revision where doc_id = $1", [byAgent.id]);
    expect(authors.rows).toEqual([{ author_user_id: null, author_agent_id: null }]);
  });

  test("an owner with docs in their own project can be deleted", async () => {
    const w = await world();
    await createDoc(human(w.owner), w.projectId, { title: "Mine" });
    await createDoc(w.ownerAgent, w.projectId, { title: "My agent's" });
    await db.query("delete from auth.users where id = $1", [w.owner]);
    expect((await db.query("select 1 from doc where project_id = $1", [w.projectId])).rows).toHaveLength(0);
  });

  test("clients still can't change a creator, even to null", async () => {
    const w = await world();
    const doc = await createDoc(human(w.member), w.projectId);
    await expect(
      as(db, { sub: w.member }, (tx) => tx.query("update doc set created_by_user_id = null where id = $1", [doc.id])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.query("update doc set created_by_user_id = $2 where id = $1", [doc.id, w.owner]),
    ).rejects.toThrow(/creator can't be changed/);
    // Only the foreign keys may clear it: a direct update, even as a superuser, can't.
    await expect(db.query("update doc set created_by_user_id = null where id = $1", [doc.id])).rejects.toThrow(
      /creator can't be changed/,
    );
  });
});
