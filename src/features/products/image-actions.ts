"use server";

import { z } from "zod";

import { loadProductImageUrls } from "@/features/products/images";
import { authorizeAction } from "@/lib/auth";
import { createUserDb } from "@/lib/db/server";
import { actionError, type ActionResult } from "@/lib/errors";
import { photosEnabled } from "@/lib/r2";

const inputSchema = z.object({ productIds: z.array(z.uuid()).max(100) });

// Links to the photos of products shown in a client screen (the receive and ship-out screens find
// their products after the page has loaded). Staff only; products without a photo are left out.
export async function productImageUrlsAction(
  input: unknown,
): Promise<ActionResult<Record<string, string>>> {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  }
  if (!photosEnabled()) return { ok: true, data: {} };
  const urls = await loadProductImageUrls(
    await createUserDb(),
    parsed.data.productIds,
  );
  return { ok: true, data: Object.fromEntries(urls) };
}
