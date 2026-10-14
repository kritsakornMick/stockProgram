import { HubTabs, type HubTab } from "@/components/hub-tabs";
import { getFeatures } from "@/lib/features.server";
import type { Features } from "@/lib/features";

// A hub tab row where some tabs belong to a feature switch: a tab whose switch is off is left out,
// and the row disappears when only one tab is left (a single tab is just the page itself).
export async function FeatureHubTabs({
  tabs,
  gates,
  active,
  label,
}: {
  tabs: readonly HubTab[];
  gates: Partial<Record<string, keyof Features>>;
  active: string;
  label: string;
}) {
  const features = await getFeatures();
  const shown = tabs.filter((tab) => {
    const gate = gates[tab.id];
    return gate === undefined || features[gate];
  });
  if (shown.length < 2) return null;
  return <HubTabs tabs={shown} active={active} label={label} />;
}
