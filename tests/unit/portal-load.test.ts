import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

// The portal list looks for product photos; these tests run without R2 (photos off), and the module
// that reads the R2 settings is not loaded.
vi.mock("@/lib/r2", () => ({
  photosEnabled: () => false,
  presignImage: () => Promise.resolve(null),
}));

import { loadPortalData } from "@/features/portal/queries";
import type { PortalParams } from "@/features/portal/types";
import type { Database } from "@/types/database";

// Phase 3 review MINOR-1: a portal function that refuses the caller (FORBIDDEN) means "no access",
// which the page and the live fetcher handle by ending the session. Any other failure stays an
// error.

const PARAMS: PortalParams = {
  tab: "stock",
  q: "",
  from: "2026-10-01",
  to: "2026-10-08",
};

function clientFailingWith(message: string): SupabaseClient<Database> {
  const result = { data: null, error: { message } };
  return {
    rpc: () => Promise.resolve(result),
  } as unknown as SupabaseClient<Database>;
}

describe("loadPortalData", () => {
  it("reports FORBIDDEN as no access", async () => {
    const loaded = await loadPortalData(clientFailingWith("FORBIDDEN"), PARAMS);
    expect(loaded).toEqual({ ok: false, forbidden: true });
  });

  it("reports any other failure as a plain failure", async () => {
    const loaded = await loadPortalData(
      clientFailingWith("connection reset"),
      PARAMS,
    );
    expect(loaded).toEqual({ ok: false, forbidden: false });
  });
});
