import "server-only";

import { cache } from "react";

import { ALL_FEATURES_ON, parseFeatures, type Features } from "@/lib/features";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

// The feature switches, read once per request (cached for the request) with the caller's own
// client. A failed read counts as "all on": the database enforces the switches anyway.
export const getFeatures = cache(async (): Promise<Features> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("app_features");
  if (error) {
    logger.error("features.read_failed", error);
    return ALL_FEATURES_ON;
  }
  return parseFeatures(data);
});
