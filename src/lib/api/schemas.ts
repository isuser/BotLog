import { z } from "zod";
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES } from "./attachments";
import { HANDLE_FORMAT_MESSAGE, HANDLE_REGEX, normalizeHandle } from "@/lib/handle";
import { THEMES } from "./profile";

export const TASK_STATUSES = ["backlog", "todo", "in_progress", "done"] as const;
export const TASK_TYPES = ["feature", "bug", "improvement"] as const;
export const TASK_PRIORITIES = ["none", "low", "medium", "high", "urgent"] as const;
export const EPIC_STATUSES = ["planned", "in_progress", "done", "canceled"] as const;

const taskStatus = z.enum(TASK_STATUSES);
const taskType = z.enum(TASK_TYPES);
const taskPriority = z.enum(TASK_PRIORITIES);
const version = z.number().int().positive();

/** `null` unassigns; otherwise a user or an agent, never both. */
const assignee = z
  .object({ type: z.enum(["user", "agent"]), id: z.uuid() })
  .strict()
  .nullable();

const taskFields = {
  title: z.string().trim().min(1).max(500),
  description: z.string().max(100_000),
  type: taskType,
  priority: taskPriority,
  epic_id: z.uuid().nullable(),
  assignee,
  due_date: z.iso.date().nullable(),
  /** The task's labels, replacing the current ones. Each must belong to the task's project. */
  label_ids: z.array(z.uuid()).max(20),
};

export const createProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    key: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z][A-Z0-9]{1,3}$/, "2 to 4 letters or digits, starting with a letter"),
    description: z.string().max(10_000).optional(),
  })
  .strict();

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().max(10_000).optional(),
    /** How many days a finished task stays on the board. */
    done_window_days: z.number().int().min(1).max(365).optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, "Send at least one field to change.");

/** A task goes to a column (`column_id`), or to a status's column (`status`); not both. */
const oneTarget = (body: { status?: unknown; column_id?: unknown }) => !(body.status && body.column_id);
const ONE_TARGET = "Send status or column_id, not both.";

export const createTaskSchema = z
  .object({ ...taskFields, status: taskStatus, column_id: z.uuid() })
  .partial()
  .required({ title: true })
  .strict()
  .refine(oneTarget, ONE_TARGET);

export const updateTaskSchema = z
  .object({ ...taskFields })
  .partial()
  .extend({ version })
  .strict()
  .refine((body) => Object.keys(body).length > 1, "Send at least one field to change besides version.");

/**
 * Moves a task to a column (or a status's column) and/or position. `after_id` is the task
 * that should end up directly above it, `before_id` the one directly below; with neither,
 * it goes to the top.
 */
export const moveTaskSchema = z
  .object({
    status: taskStatus.optional(),
    column_id: z.uuid().optional(),
    after_id: z.string().min(1).optional(),
    before_id: z.string().min(1).optional(),
    version,
  })
  .strict()
  .refine(oneTarget, ONE_TARGET);

export const createCommentSchema = z.object({ body: z.string().trim().min(1).max(20_000) }).strict();
export const updateCommentSchema = createCommentSchema;

/** An image about to be uploaded. The bucket checks the type and size again on upload. */
export const createAttachmentSchema = z
  .object({
    file_name: z.string().trim().min(1).max(255),
    content_type: z.enum(ATTACHMENT_TYPES, { error: "Images must be JPEG or GIF." }),
    size: z.number().int().positive().max(MAX_ATTACHMENT_BYTES, { error: "Images can be up to 2 MB." }),
  })
  .strict();

export const taskListFilters = z.object({
  status: z
    .string()
    .transform((value) => value.split(","))
    .pipe(z.array(taskStatus))
    .optional(),
  type: taskType.optional(),
  priority: taskPriority.optional(),
  /** `me`, `none`, `user:<uuid>` or `agent:<uuid>`. */
  assignee: z
    .union([
      z.literal("me"),
      z.literal("none"),
      z.templateLiteral(["user:", z.uuid()]),
      z.templateLiteral(["agent:", z.uuid()]),
    ])
    .optional(),
  /** An epic id, or `none` for tasks without an epic. */
  epic_id: z.union([z.literal("none"), z.uuid()]).optional(),
  /** Only tasks with this label. */
  label: z.uuid().optional(),
  /** Only tasks in this column. */
  column_id: z.uuid().optional(),
  /** Text search: a short ID like BOT-42 (or just 42), or words in the title. */
  q: z.string().trim().min(1).max(200).optional(),
  archived: z.enum(["true", "false"]).optional(),
});

const agentFields = {
  name: z.string().trim().min(1).max(100),
  description: z.string().max(2_000),
  avatar: z.string().trim().max(500).nullable(),
};

export const createAgentSchema = z
  .object(agentFields)
  .partial()
  .required({ name: true })
  .strict();

export const updateAgentSchema = z
  .object(agentFields)
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, "Send at least one field to change.");

/** A new invite link: the role it grants (never owner) and how long it works. */
export const createInviteSchema = z
  .object({
    role: z.enum(["admin", "member"]).default("member"),
    expires_in: z.enum(["1h", "24h", "7d"]).default("1h"),
  })
  .strict();

/** An invite token, sent in the body so it never appears in a URL path or request log. */
export const inviteTokenSchema = z.object({ token: z.string().max(200) }).strict();

export const updateMemberSchema = z.object({ role: z.enum(["admin", "member"]) }).strict();

export const agentListFilters = z.object({ archived: z.enum(["true", "false"]).optional() });

export const createApiKeySchema = z.object({ name: z.string().trim().min(1).max(100) }).strict();

export const apiKeyListFilters = z.object({ revoked: z.enum(["true", "false"]).optional() });

export const updateProfileSchema = z
  .object({ name: z.string().trim().max(100), theme: z.enum(THEMES), open_task_after_create: z.boolean() })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, "Send at least one field to change.");

export const updateWorkspaceSchema = z
  .object({ handle: z.string().transform(normalizeHandle).pipe(z.string().regex(HANDLE_REGEX, HANDLE_FORMAT_MESSAGE)) })
  .strict();

const epicFields = {
  title: z.string().trim().min(1).max(500),
  description: z.string().max(100_000),
  status: z.enum(EPIC_STATUSES),
  target_date: z.iso.date().nullable(),
};

export const createEpicSchema = z.object(epicFields).partial().required({ title: true }).strict();

export const updateEpicSchema = z
  .object(epicFields)
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, "Send at least one field to change.");

export const epicListFilters = z.object({
  status: z.enum(EPIC_STATUSES).optional(),
  archived: z.enum(["true", "false"]).optional(),
});

/**
 * Where a column goes. What a custom column counts as follows from it: To do before In
 * progress, In progress from there to Done (set by the database).
 */
const columnPlace = {
  /** The column that should end up directly left of it. */
  after_id: z.uuid().optional(),
  /** The column that should end up directly right of it. */
  before_id: z.uuid().optional(),
};

export const createColumnSchema = z
  .object({ name: z.string().trim().min(1).max(50), ...columnPlace })
  .strict();

export const updateColumnSchema = z
  .object({
    name: z.string().trim().min(1).max(50).optional(),
    hidden: z.boolean().optional(),
    ...columnPlace,
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, "Send at least one field to change.");

export const deleteColumnQuery = z.object({
  /** Where the column's tasks go. Defaults to the built-in column for its status. */
  move_to: z.uuid().optional(),
});

const labelFields = {
  name: z.string().trim().min(1).max(50),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "A hex colour like #84cc16"),
};

export const createLabelSchema = z.object(labelFields).partial().required({ name: true }).strict();

export const updateLabelSchema = z
  .object(labelFields)
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, "Send at least one field to change.");

// Docs (BOT-42)

const docSlug = z
  .string()
  .trim()
  .toLowerCase()
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Lowercase letters and digits in words joined by single dashes");

const docFields = {
  title: z.string().trim().min(1).max(500),
  body: z.string().max(500_000),
  /** The page's URL name, unique in the project. Generated from the title when left out. */
  slug: docSlug,
};

/** Where a page goes among its siblings: below `after_id` and/or above `before_id` (doc refs). */
const docPlace = {
  after_id: z.string().min(1).optional(),
  before_id: z.string().min(1).optional(),
};

/** A doc ref (UUID or `KEY:slug`) for the parent page, or null for the top level. */
const docParent = z.string().min(1).nullable();

/** A new page, last among its siblings unless `after_id`/`before_id` place it. */
export const createDocSchema = z
  .object({ ...docFields, parent_id: docParent })
  .partial()
  .required({ title: true })
  .extend(docPlace)
  .strict();

export const updateDocSchema = z
  .object(docFields)
  .partial()
  .extend({ version })
  .strict()
  .refine((body) => Object.keys(body).length > 1, "Send at least one field to change besides version.");

/**
 * Moves a page under another parent (`parent_id`; null for the top level, left out to stay)
 * and among its new siblings (last unless `after_id`/`before_id` say otherwise).
 */
export const moveDocSchema = z.object({ parent_id: docParent.optional(), ...docPlace, version }).strict();

export const docListFilters = z.object({ archived: z.enum(["true", "false"]).optional() });

// Docs search and revisions (BOT-41)

/** `?q=` for doc search, in web search syntax: words, "quoted phrases", `or`, `-excluded`. */
export const docSearchQuery = z.object({
  q: z.string().trim().min(1, "Send a search query in q.").max(200),
});

/** A revision number in the path: the doc version the snapshot is of. */
export const docRevisionParam = z.coerce.number().int().positive().max(2_147_483_647);

/** The doc's current `version`, as last read: a stale one is a 409. */
export const restoreDocRevisionSchema = z.object({ version }).strict();
