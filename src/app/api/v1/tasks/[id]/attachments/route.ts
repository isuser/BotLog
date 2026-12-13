import { startAttachmentUpload } from "@/lib/api/attachments";
import { json, parseBody, route } from "@/lib/api/handler";
import { createAttachmentSchema } from "@/lib/api/schemas";
import { getTaskRow } from "@/lib/api/tasks";

type Params = { id: string };

/** Starts an image upload for the task: the attachment plus a signed `upload_url` to `PUT` the file to. */
export const POST = route<Params>(async ({ db, request, params }) => {
  const fields = await parseBody(request, createAttachmentSchema);
  const task = await getTaskRow(db, params.id);
  return json(await startAttachmentUpload(db, { task_id: task.id }, fields), 201);
});
