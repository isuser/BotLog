import "server-only";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import * as attachmentRoute from "@/app/api/v1/attachments/[id]/route";
import * as commentRoute from "@/app/api/v1/comments/[id]/route";
import * as docMove from "@/app/api/v1/docs/[id]/move/route";
import * as docRevisions from "@/app/api/v1/docs/[id]/revisions/route";
import * as docRevision from "@/app/api/v1/docs/[id]/revisions/[version]/route";
import * as docRoute from "@/app/api/v1/docs/[id]/route";
import * as epicRoute from "@/app/api/v1/epics/[id]/route";
import * as meTasks from "@/app/api/v1/me/tasks/route";
import * as projectColumns from "@/app/api/v1/projects/[id]/columns/route";
import * as projectDocs from "@/app/api/v1/projects/[id]/docs/route";
import * as projectDocSearch from "@/app/api/v1/projects/[id]/docs/search/route";
import * as projectEpics from "@/app/api/v1/projects/[id]/epics/route";
import * as projectLabels from "@/app/api/v1/projects/[id]/labels/route";
import * as projectTasks from "@/app/api/v1/projects/[id]/tasks/route";
import * as projects from "@/app/api/v1/projects/route";
import * as taskActivity from "@/app/api/v1/tasks/[id]/activity/route";
import * as taskComments from "@/app/api/v1/tasks/[id]/comments/route";
import * as taskMove from "@/app/api/v1/tasks/[id]/move/route";
import * as taskRoute from "@/app/api/v1/tasks/[id]/route";
import { ATTACHMENT_TYPES } from "@/lib/api/attachments";
import { EPIC_STATUSES, TASK_PRIORITIES, TASK_STATUSES, TASK_TYPES } from "@/lib/api/schemas";
import { supabaseUrl } from "@/lib/supabase/config";
import { callApi, callApiResponse, McpApiError } from "./call-api";
import { applyDocEdits, DOC_BODY_MAX, DocPatchError, type DocEdit } from "./doc-patch";
import { AGENT_RULES } from "./rules";

/** The default agent rules, sent to every AI client. The user's own prompt can override them. */
export const INSTRUCTIONS = `Botlog is a kanban board you share with humans. You work on tasks through these tools.

Default rules (the user's own instructions to you take precedence):
${AGENT_RULES.map((rule) => `- ${rule}`).join("\n")}

Tasks can be referred to by short ID (like BOT-42) or UUID, projects by key (like BOT) or UUID, and docs by reference (like BOT:getting-started) or UUID. The full form with the workspace handle in front (like ana/BOT-42, ana/BOT and ana/BOT:getting-started, the full_id, full_key and full_ref fields) always picks one.`;

const RECENT_ACTIVITY = 20;
const MAX_COMMENTS = 100;

const taskId = z.string().min(1).describe("Task short ID like BOT-42 (or its full form like ana/BOT-42), or its UUID");
const projectRef = z.string().min(1).describe("Project key like BOT (or its full form like ana/BOT), or its UUID");
const version = z
  .number()
  .int()
  .positive()
  .describe("The task's current version, from your last read. A stale version fails with a 409 conflict.");
const cursor = z.string().optional().describe("next_cursor from the previous page");
const status = z.enum(TASK_STATUSES);
const statuses = z.array(status).min(1).optional().describe("Only tasks in these statuses");
const assignee = z
  .string()
  .regex(/^(me|none|(user|agent):[0-9a-f-]{36})$/i)
  .describe('"me" (you), "none" (unassigned), "user:<uuid>" or "agent:<uuid>"');

const taskFields = {
  title: z.string().min(1).max(500).optional(),
  description: z.string().max(100_000).optional().describe("Markdown"),
  type: z.enum(TASK_TYPES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  assignee: assignee.optional(),
  due_date: z.string().nullable().optional().describe("YYYY-MM-DD, or null to clear"),
  epic_id: z.string().nullable().optional().describe("Epic UUID from list_epics, or null to take it out of its epic"),
  labels: z
    .array(z.string().min(1))
    .max(20)
    .optional()
    .describe("Label names or UUIDs from the task's project; replaces the current labels. [] removes all."),
};

const epicFields = {
  title: z.string().min(1).max(500),
  description: z.string().max(100_000).optional().describe("Markdown"),
  status: z.enum(EPIC_STATUSES).optional(),
  target_date: z.string().nullable().optional().describe("YYYY-MM-DD, or null to clear"),
};

const docRef = z
  .string()
  .min(1)
  .describe("Doc reference like BOT:getting-started (or its full form like ana/BOT:getting-started), or its UUID");
const docVersion = z
  .number()
  .int()
  .positive()
  .describe("The doc's current version, from your last read. A stale version fails with a 409 conflict.");
const docPlace = {
  after_id: docRef.optional().describe("Sibling page it should come right after"),
  before_id: docRef.optional().describe("Sibling page it should come right before"),
};
const docEdit = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("replace_section"),
      heading: z.string().min(1).max(500).describe('Heading text like "Setup", or with its level like "## Setup"'),
      content: z.string().max(DOC_BODY_MAX).describe("New Markdown for under the heading (the heading itself stays)"),
    })
    .describe("Replace the text under a heading, up to the next heading of the same or a higher level"),
  z
    .object({
      op: z.literal("append"),
      content: z.string().min(1).max(DOC_BODY_MAX).describe("Markdown to add"),
      heading: z.string().min(1).max(500).optional().describe("Add at the end of this section instead of the end of the doc"),
    })
    .describe("Add text at the end of the doc or of a section"),
  z
    .object({
      op: z.literal("replace"),
      find: z.string().min(1).max(DOC_BODY_MAX).describe("Exact text to find, including spaces and line breaks"),
      replace: z.string().max(DOC_BODY_MAX).describe("Text to put in its place"),
      all: z.boolean().optional().describe("Replace every occurrence; by default the text must occur once"),
    })
    .describe("Replace exact text"),
]);

type DocSummary = { id: string; ref: string; full_ref: string; title: string; parent_id: string | null; updated_at: string };
type DocMatch = DocSummary & { snippet: string };
type DocBody = { id: string; version: number; body: string; archived_at: string | null };

type Label = { id: string; name: string };
type Column = { id: string; name: string; hidden: boolean };

const column = z
  .string()
  .min(1)
  .describe("Column name (like In review) or UUID, from list_columns");

type Data<T = unknown> = { data: T };

/**
 * An MCP server whose tools act as the agent behind `apiKey`. Built per request: the
 * server holds no state, and every tool call goes through the REST API.
 */
export function createBotlogServer({ apiKey, agentId }: { apiKey: string; agentId: string }) {
  const server = new McpServer({ name: "botlog", version: "0.1.0" }, { instructions: INSTRUCTIONS });

  /** `assignee` as the API wants it: "me" is the calling agent. */
  const toAssignee = (value: string | undefined) => {
    if (value === undefined) return undefined;
    if (value === "none") return null;
    if (value === "me") return { type: "agent" as const, id: agentId };
    const [type, id] = value.split(":") as ["user" | "agent", string];
    return { type, id: id.toLowerCase() };
  };

  /** A project's labels, every page. */
  const projectLabelList = async (project: string) => {
    const labels: Label[] = [];
    let cursor: string | undefined;
    do {
      const page = (await callApi(projectLabels.GET, apiKey, {
        params: { id: project },
        query: { limit: 100, cursor },
      })) as Data<Label[]> & { next_cursor: string | null };
      labels.push(...page.data);
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
    return labels;
  };

  /** A project's columns, in board order (projects have a handful, so one page). */
  const projectColumnList = async (project: string) =>
    ((await callApi(projectColumns.GET, apiKey, { params: { id: project }, query: { limit: 100 } })) as Data<Column[]>)
      .data;

  /** A column name or id to its id. Unknown names fail with the project's column names listed. */
  const toColumnId = async (project: string, ref: string | undefined) => {
    if (ref === undefined) return undefined;
    const columns = await projectColumnList(project);
    const match = columns.find((c) => c.id === ref.toLowerCase() || c.name.toLowerCase() === ref.trim().toLowerCase());
    if (!match) {
      throw new McpApiError(400, {
        error: {
          code: "invalid_reference",
          message: `No column "${ref}" in this project (columns: ${columns.map((c) => c.name).join(", ")}).`,
        },
      });
    }
    return match.id;
  };

  /** Label names or ids to ids. Unknown names fail with the project's label names listed. */
  const toLabelIds = async (project: string, refs: string[] | undefined) => {
    if (refs === undefined) return undefined;
    if (refs.length === 0) return [];
    const labels = await projectLabelList(project);
    return refs.map((ref) => {
      const match = labels.find((l) => l.id === ref.toLowerCase() || l.name.toLowerCase() === ref.trim().toLowerCase());
      if (!match) {
        const known = labels.map((l) => l.name).join(", ") || "none yet";
        throw new McpApiError(400, {
          error: {
            code: "invalid_reference",
            message: `No label "${ref}" in this project (labels: ${known}). Create it with create_label first.`,
          },
        });
      }
      return match.id;
    });
  };

  server.registerTool(
    "list_projects",
    {
      description: "List the projects you can see (yours and ones shared with you), with task counts per status, your role in each and who owns it.",
      inputSchema: z.object({ cursor }),
      annotations: { readOnlyHint: true },
    },
    ({ cursor }) => run(() => callApi(projects.GET, apiKey, { query: { cursor } })),
  );

  server.registerTool(
    "list_my_tasks",
    {
      description:
        "List the tasks assigned to you, across all projects, in board order. Start here to find work.",
      inputSchema: z.object({ status: statuses, cursor }),
      annotations: { readOnlyHint: true },
    },
    ({ status, cursor }) =>
      run(() => callApi(meTasks.GET, apiKey, { query: { status: status?.join(","), cursor } })),
  );

  server.registerTool(
    "list_tasks",
    {
      description: "List a project's tasks in board order, with optional filters.",
      inputSchema: z.object({
        project: projectRef,
        status: statuses,
        column: column.optional().describe("Only tasks in this column (name or UUID)"),
        type: z.enum(TASK_TYPES).optional(),
        priority: z.enum(TASK_PRIORITIES).optional(),
        assignee: assignee.optional(),
        epic_id: z.string().optional().describe('Epic UUID, or "none" for tasks without an epic'),
        label: z.string().min(1).optional().describe("Only tasks with this label (name or UUID)"),
        q: z.string().min(1).max(200).optional().describe("Search: a short ID like BOT-42, or words in the title"),
        cursor,
      }),
      annotations: { readOnlyHint: true },
    },
    ({ project, status, column, assignee, label, ...filters }) =>
      run(async () =>
        callApi(projectTasks.GET, apiKey, {
          params: { id: project },
          query: {
            ...filters,
            status: status?.join(","),
            column_id: await toColumnId(project, column),
            assignee: assignee && (assignee === "me" ? `agent:${agentId}` : assignee.toLowerCase()),
            label: label && (await toLabelIds(project, [label]))?.[0],
          },
        }),
      ),
  );

  server.registerTool(
    "get_task",
    {
      description:
        "Get a task with everything needed to work on it: fields, epic, labels, description, comments (oldest first) and recent activity (newest first). An agent assignee, comment author or activity actor includes its owner (the person it works for).",
      inputSchema: z.object({ id: taskId }),
      annotations: { readOnlyHint: true },
    },
    ({ id }) =>
      run(async () => {
        const params = { id };
        const [task, comments, activity] = (await Promise.all([
          callApi(taskRoute.GET, apiKey, { params }),
          callApi(taskComments.GET, apiKey, { params, query: { limit: MAX_COMMENTS } }),
          callApi(taskActivity.GET, apiKey, { params, query: { limit: RECENT_ACTIVITY } }),
        ])) as [Data<object>, Data<unknown[]> & { next_cursor: string | null }, Data<unknown[]>];
        return {
          data: {
            ...task.data,
            comments: comments.data,
            ...(comments.next_cursor ? { more_comments: true } : {}),
            recent_activity: activity.data,
          },
        };
      }),
  );

  server.registerTool(
    "create_task",
    {
      description:
        "Create a task at the top of a column: `column`, or the column for `status` (backlog by default). Optionally in an epic and with labels.",
      inputSchema: z.object({
        project: projectRef,
        ...taskFields,
        title: z.string().min(1).max(500),
        status: status.optional(),
        column: column.optional().describe("Column name or UUID from list_columns. Send this or status, not both."),
      }),
    },
    ({ project, assignee, labels, column, ...fields }) =>
      run(async () =>
        callApi(projectTasks.POST, apiKey, {
          method: "POST",
          params: { id: project },
          body: {
            ...fields,
            column_id: await toColumnId(project, column),
            assignee: toAssignee(assignee),
            label_ids: await toLabelIds(project, labels),
          },
        }),
      ),
  );

  server.registerTool(
    "update_task",
    {
      description:
        "Edit a task's fields, epic or labels. Send only the fields to change, plus the version from your last read. Use move_task to change status.",
      inputSchema: z.object({ id: taskId, version, ...taskFields }),
    },
    ({ id, assignee, labels, ...fields }) =>
      run(async () => {
        let labelIds: string[] | undefined;
        if (labels !== undefined) {
          const task = (await callApi(taskRoute.GET, apiKey, { params: { id } })) as Data<{ project_id: string }>;
          labelIds = await toLabelIds(task.data.project_id, labels);
        }
        return callApi(taskRoute.PATCH, apiKey, {
          method: "PATCH",
          params: { id },
          body: { ...fields, assignee: toAssignee(assignee), label_ids: labelIds },
        });
      }),
  );

  server.registerTool(
    "move_task",
    {
      description:
        "Move a task to another column, or to a status's column, and/or change its position in the column. Without after_id or before_id it goes to the top of the column. A status it already has leaves it in its current column.",
      inputSchema: z.object({
        id: taskId,
        version,
        status: status.optional(),
        column: column.optional().describe("Column name or UUID from list_columns. Send this or status, not both."),
        after_id: z.string().min(1).optional().describe("Task that should end up directly above it"),
        before_id: z.string().min(1).optional().describe("Task that should end up directly below it"),
      }),
    },
    ({ id, column, ...body }) =>
      run(async () => {
        let columnId: string | undefined;
        if (column !== undefined) {
          const task = (await callApi(taskRoute.GET, apiKey, { params: { id } })) as Data<{ project_id: string }>;
          columnId = await toColumnId(task.data.project_id, column);
        }
        return callApi(taskMove.POST, apiKey, { method: "POST", params: { id }, body: { ...body, column_id: columnId } });
      }),
  );

  server.registerTool(
    "list_epics",
    {
      description:
        "List a project's epics (groups of tasks) with progress: task counts per status and percent done.",
      inputSchema: z.object({ project: projectRef, status: z.enum(EPIC_STATUSES).optional(), cursor }),
      annotations: { readOnlyHint: true },
    },
    ({ project, ...query }) => run(() => callApi(projectEpics.GET, apiKey, { params: { id: project }, query })),
  );

  server.registerTool(
    "create_epic",
    {
      description: "Create an epic in a project. Add tasks to it with create_task or update_task (epic_id).",
      inputSchema: z.object({ project: projectRef, ...epicFields }),
    },
    ({ project, ...body }) =>
      run(() => callApi(projectEpics.POST, apiKey, { method: "POST", params: { id: project }, body })),
  );

  server.registerTool(
    "update_epic",
    {
      description: "Edit an epic's title, description, status or target date. Send only the fields to change.",
      inputSchema: z.object({ id: z.string().min(1).describe("Epic UUID"), ...epicFields, title: epicFields.title.optional() }),
    },
    ({ id, ...body }) => run(() => callApi(epicRoute.PATCH, apiKey, { method: "PATCH", params: { id }, body })),
  );

  server.registerTool(
    "list_columns",
    {
      description:
        "List a project's board columns in order: name, the status its tasks count as (counts_as), whether it's hidden, and its task count.",
      inputSchema: z.object({ project: projectRef }),
      annotations: { readOnlyHint: true },
    },
    ({ project }) => run(async () => ({ data: await projectColumnList(project) })),
  );

  server.registerTool(
    "list_labels",
    {
      description: "List a project's labels.",
      inputSchema: z.object({ project: projectRef }),
      annotations: { readOnlyHint: true },
    },
    ({ project }) => run(async () => ({ data: await projectLabelList(project) })),
  );

  server.registerTool(
    "create_label",
    {
      description: "Create a label in a project. Names are unique in the project, ignoring case.",
      inputSchema: z.object({
        project: projectRef,
        name: z.string().min(1).max(50),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("Hex colour like #84cc16"),
      }),
    },
    ({ project, ...body }) =>
      run(() => callApi(projectLabels.POST, apiKey, { method: "POST", params: { id: project }, body })),
  );

  server.registerTool(
    "add_comment",
    {
      description: "Comment on a task, as you. Markdown is supported.",
      inputSchema: z.object({ id: taskId, body: z.string().min(1).max(20_000) }),
    },
    ({ id, body }) =>
      run(() => callApi(taskComments.POST, apiKey, { method: "POST", params: { id }, body: { body } })),
  );

  server.registerTool(
    "edit_comment",
    {
      description: "Replace the text of one of your own comments. Comment IDs come from get_task. Markdown is supported.",
      inputSchema: z.object({
        comment_id: z.string().min(1).describe("Comment UUID, from get_task"),
        body: z.string().min(1).max(20_000),
      }),
    },
    ({ comment_id, body }) =>
      run(() => callApi(commentRoute.PATCH, apiKey, { method: "PATCH", params: { id: comment_id }, body: { body } })),
  );

  server.registerTool(
    "list_docs",
    {
      description:
        "List a project's docs (its pages of Markdown documentation) as a tree: titles and references only, parents before children. Read one with get_doc.",
      inputSchema: z.object({ project: projectRef }),
      annotations: { readOnlyHint: true },
    },
    ({ project }) =>
      run(async () => {
        const tree = (await callApi(projectDocs.GET, apiKey, { params: { id: project } })) as Data<DocSummary[]> & {
          truncated: boolean;
        };
        return {
          data: tree.data.map(({ id, ref, full_ref, title, parent_id, updated_at }) => ({
            id, ref, full_ref, title, parent_id, updated_at,
          })),
          ...(tree.truncated ? { truncated: true } : {}),
        };
      }),
  );

  server.registerTool(
    "search_docs",
    {
      description:
        "Search a project's docs by words in their title and body (web search syntax: \"exact phrase\", -exclude, or). Best matches first, each with a short snippet.",
      inputSchema: z.object({ project: projectRef, q: z.string().min(1).max(200), cursor }),
      annotations: { readOnlyHint: true },
    },
    ({ project, q, cursor }) =>
      run(async () => {
        const result = (await callApi(projectDocSearch.GET, apiKey, {
          params: { id: project },
          query: { q, cursor, limit: 20 },
        })) as Data<DocMatch[]> & { next_cursor: string | null };
        return {
          data: result.data.map(({ id, ref, full_ref, title, parent_id, updated_at, snippet }) => ({
            id, ref, full_ref, title, parent_id, updated_at, snippet,
          })),
          next_cursor: result.next_cursor,
        };
      }),
  );

  server.registerTool(
    "get_doc",
    {
      description: "Get a doc with its Markdown body, version, and who last changed it.",
      inputSchema: z.object({ id: docRef }),
      annotations: { readOnlyHint: true },
    },
    ({ id }) => run(() => callApi(docRoute.GET, apiKey, { params: { id } })),
  );

  server.registerTool(
    "create_doc",
    {
      description:
        "Create a doc (a page of Markdown) in a project, at the top level or under a parent page, last among its siblings unless after_id/before_id place it.",
      inputSchema: z.object({
        project: projectRef,
        title: z.string().min(1).max(500),
        body: z.string().max(DOC_BODY_MAX).optional().describe("Markdown"),
        parent_id: docRef.optional().describe("Parent page; leave out for the top level"),
        slug: z.string().max(100).optional().describe("URL name like getting-started; made from the title if left out"),
        ...docPlace,
      }),
    },
    ({ project, ...body }) =>
      run(() => callApi(projectDocs.POST, apiKey, { method: "POST", params: { id: project }, body })),
  );

  server.registerTool(
    "update_doc",
    {
      description:
        "Change a doc's title or slug, or replace its whole body. To change part of the body, use edit_doc instead.",
      inputSchema: z.object({
        id: docRef,
        version: docVersion,
        title: z.string().min(1).max(500).optional(),
        body: z.string().max(DOC_BODY_MAX).optional().describe("The whole new Markdown body"),
        slug: z.string().max(100).optional(),
      }),
    },
    ({ id, ...body }) => run(() => callApi(docRoute.PATCH, apiKey, { method: "PATCH", params: { id }, body })),
  );

  server.registerTool(
    "edit_doc",
    {
      description:
        "Change part of a doc's body without resending it: replace the text under a heading, replace exact text, or append. Edits apply in order; if one can't be applied, nothing is saved.",
      inputSchema: z.object({
        id: docRef,
        version: docVersion,
        edits: z.array(docEdit).min(1).max(20),
      }),
    },
    ({ id, version, edits }) =>
      run(async () => {
        const doc = ((await callApi(docRoute.GET, apiKey, { params: { id } })) as Data<DocBody>).data;
        if (doc.version !== version) {
          throw new McpApiError(409, {
            error: {
              code: "conflict",
              message: `This doc was changed since you read it (now version ${doc.version}). Call get_doc and retry with the new version.`,
            },
          });
        }
        let body: string;
        try {
          body = applyDocEdits(doc.body, edits as DocEdit[]);
        } catch (error) {
          if (!(error instanceof DocPatchError)) throw error;
          throw new McpApiError(400, { error: { code: "bad_request", message: error.message } });
        }
        if (body === doc.body) return callApi(docRoute.GET, apiKey, { params: { id: doc.id } });
        return callApi(docRoute.PATCH, apiKey, { method: "PATCH", params: { id: doc.id }, body: { version, body } });
      }),
  );

  server.registerTool(
    "move_doc",
    {
      description:
        "Move a doc under another parent page (or to the top level with parent_id null) and/or among its siblings.",
      inputSchema: z.object({
        id: docRef,
        version: docVersion,
        parent_id: docRef.nullable().optional().describe("New parent page, null for the top level; leave out to keep the parent"),
        ...docPlace,
      }),
    },
    ({ id, ...body }) => run(() => callApi(docMove.POST, apiKey, { method: "POST", params: { id }, body })),
  );

  server.registerTool(
    "list_doc_revisions",
    {
      description:
        "List a doc's revisions, newest first: version, title, who made it (person or agent) and when. Quick edits by the same author are kept as one revision.",
      inputSchema: z.object({ id: docRef, cursor }),
      annotations: { readOnlyHint: true },
    },
    ({ id, cursor }) => run(() => callApi(docRevisions.GET, apiKey, { params: { id }, query: { cursor } })),
  );

  server.registerTool(
    "get_doc_revision",
    {
      description: "Get one revision of a doc with its full Markdown body, to see what changed.",
      inputSchema: z.object({
        id: docRef,
        version: z.number().int().positive().describe("The revision's version, from list_doc_revisions"),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ id, version }) =>
      run(() => callApi(docRevision.GET, apiKey, { params: { id, version: String(version) } })),
  );

  server.registerTool(
    "get_attachment",
    {
      description:
        "Look at an image from a task's description or comments. Images there are Markdown links like ![name](/api/v1/attachments/<id>); pass the link or the id.",
      inputSchema: z.object({
        id: z.string().min(1).describe("The image link (/api/v1/attachments/<id>) or the attachment UUID"),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      try {
        const attachmentId = id.trim().match(/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\)?$/i)?.[1] ?? id;
        // The API checks access and redirects to a short-lived signed Storage URL.
        const redirect = await callApiResponse(attachmentRoute.GET, apiKey, { params: { id: attachmentId } });
        const location = redirect.headers.get("location");
        // Only ever fetch from our own Supabase project.
        // The location is a signed URL, so it stays out of error messages and logs.
        if (!location || new URL(location).origin !== new URL(supabaseUrl).origin) {
          throw new Error("The attachment redirected somewhere other than Storage");
        }
        const image = await fetch(location, { redirect: "error" });
        if (!image.ok) throw new Error(`Storage answered ${image.status}`);
        const mimeType = image.headers.get("content-type")?.split(";")[0].trim() ?? "";
        if (!(ATTACHMENT_TYPES as readonly string[]).includes(mimeType)) {
          throw new Error(`Storage served an attachment as ${mimeType || "no type"}`);
        }
        const data = Buffer.from(await image.arrayBuffer()).toString("base64");
        return {
          content: [
            { type: "text", text: JSON.stringify({ data: { id: attachmentId.toLowerCase(), content_type: mimeType } }) },
            { type: "image", data, mimeType },
          ],
        };
      } catch (error) {
        return toolError(error);
      }
    },
  );

  return server;
}

/** Runs a tool and answers with the API's JSON, or its `{ error }` body as a tool error. */
async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const result = await fn();
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  } catch (error) {
    return toolError(error);
  }
}

/** An API error as a tool error in the API's `{ error }` shape; anything else as a generic one. */
function toolError(error: unknown): CallToolResult {
  if (!(error instanceof McpApiError)) {
    // Don't hand internal messages to the client; log them like the REST API does.
    console.error("Unhandled MCP tool error", error);
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ status: 500, error: { code: "internal", message: "Something went wrong." } }) }],
    };
  }
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ status: error.status, ...error.body }) }],
  };
}
