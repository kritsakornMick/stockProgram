import { allowedUser } from "@/lib/auth";
import { readPhoto } from "@/lib/photos";

// Product photos, for signed-in people only. A new photo gets a new name, so the browser may keep one
// for good.
export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/photos/[name]">,
) {
  if (!(await allowedUser())) return new Response(null, { status: 401 });
  const photo = await readPhoto((await params).name);
  if (!photo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(photo.bytes), {
    headers: {
      "Content-Type": photo.type,
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
