import { startAttachmentUpload } from "@/lib/api/attachments";
import { assertDocNotArchived, getDocRow } from "@/lib/api/docs";
import { json, parseBody, route } from "@/lib/api/handler";
import { createAttachmentSchema } from "@/lib/api/schemas";

type Params = { id: string };

/**
 * Starts an image upload for the doc: the attachment plus a signed `upload_url` to `PUT` the
 * file to, as for tasks. The image is served at `/api/v1/attachments/:id` to anyone with
 * access to the doc's project.
 */
export const POST = route<Params>(async ({ db, request, params }) => {
  const fields = await parseBody(request, createAttachmentSchema);
  const doc = await getDocRow(db, params.id);
  assertDocNotArchived(doc);
  return json(await startAttachmentUpload(db, { doc_id: doc.id }, fields), 201);
});
