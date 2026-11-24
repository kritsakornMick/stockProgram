import { PortalTabs } from "@/features/portal/components/portal-tabs";
import { getFeatures } from "@/lib/features.server";

// The tab row of the order pages of the portal. These pages exist only while the "orders" switch
// is on, so the orders and returns tabs are always shown here.
export async function PortalNav({ active }: { active: "orders" | "returns" }) {
  const features = await getFeatures();
  return (
    <PortalTabs
      active={active}
      showOrders
      showConsumers={features.consumers}
      className="mb-4"
    />
  );
}
