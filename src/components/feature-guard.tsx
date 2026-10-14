import { Suspense, type ReactNode } from "react";

import { requireFeature } from "@/lib/feature-gate";
import type { FeatureKey } from "@/lib/features";

async function Guard({
  feature,
  children,
}: {
  feature: FeatureKey;
  children: ReactNode;
}) {
  await requireFeature(feature);
  return <>{children}</>;
}

// For a layout that has no Suspense boundary above it (the print pages): the switch is read behind
// its own boundary, because it depends on the request.
export function FeatureGuard({
  feature,
  children,
}: {
  feature: FeatureKey;
  children: ReactNode;
}) {
  return (
    <Suspense fallback={null}>
      <Guard feature={feature}>{children}</Guard>
    </Suspense>
  );
}
