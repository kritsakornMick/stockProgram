import "server-only";

import { cache } from "react";

import { createUserDb } from "@/lib/db/server";

// The name of the signed-in customer. Row-level security lets a customer user read only its own
// customer row. Cached per request: the portal layout (top bar) and the portal page (heading) both
// show it.
export const loadPortalCustomerName = cache(async (): Promise<string> => {
  const db = await createUserDb();
  const { data } = await db.from("customers").select("name").maybeSingle();
  return data?.name ?? "";
});
