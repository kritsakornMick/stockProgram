import { authorizeFileRequest } from "@/lib/auth";
import { actionError } from "@/lib/errors";
import { MAX_FILE_BYTES } from "@/lib/table-file";
import { parseConsumerFileAction } from "@/features/consumers/actions";

// Multipart files use a dedicated endpoint: the Server Action limit stays unchanged for the app.
export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const auth = await authorizeFileRequest(["admin", "staff"]);
  if (!auth.ok)
    return Response.json(
      { ok: false, error: auth.error },
      { status: auth.status, headers },
    );
  if (Number(request.headers.get("content-length")) > MAX_FILE_BYTES + 131072)
    return Response.json(
      { ok: false, error: actionError("VALIDATION_FAILED") },
      { status: 413, headers },
    );
  const form = await request.formData().catch(() => null);
  if (!form)
    return Response.json(
      { ok: false, error: actionError("VALIDATION_FAILED") },
      { status: 400, headers },
    );
  const result = await parseConsumerFileAction(form);
  return Response.json(result, { status: result.ok ? 200 : 400, headers });
}
