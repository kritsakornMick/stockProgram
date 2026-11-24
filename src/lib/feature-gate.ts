import "server-only";

import { notFound } from "next/navigation";

import type { FeatureKey } from "@/lib/features";
import { getFeatures } from "@/lib/features.server";

// Hides a whole section while its feature switch is off: the section answers 404, like any page
// that does not exist. Existing data is kept. A section layout calls this first. The database
// refuses the work of a switched-off feature as well; this only takes the pages away.
export async function requireFeature(key: FeatureKey): Promise<void> {
  const features = await getFeatures();
  if (!features[key]) notFound();
}

// The same for a route handler (a download or an upload): a switched-off feature answers 404.
export async function featureOffResponse(
  key: FeatureKey,
): Promise<Response | null> {
  const features = await getFeatures();
  return features[key]
    ? null
    : new Response("Not Found", {
        status: 404,
        headers: { "content-type": "text/plain" },
      });
}
