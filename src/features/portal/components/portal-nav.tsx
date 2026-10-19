import { PortalTabs } from "@/features/portal/components/portal-tabs";

// The tab row of the order pages of the portal. These pages exist only while the "orders" switch
// is on, so the orders and returns tabs are always shown here.
export function PortalNav({ active }: { active: "orders" | "returns" }) {
  return <PortalTabs active={active} showOrders className="mb-4" />;
}
