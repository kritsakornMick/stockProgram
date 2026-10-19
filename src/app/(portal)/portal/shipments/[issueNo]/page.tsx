import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { ShipmentProofs } from "@/features/shipments/components/shipment-proofs";
import { loadPortalShipmentProofs } from "@/features/shipments/proof-queries";

async function Proofs({ params }: { params: Promise<{ issueNo: string }> }) {
  const { issueNo } = await params;
  if (!/^GI-[0-9]{8}-[0-9]+$/.test(issueNo)) notFound();
  const data = await loadPortalShipmentProofs(issueNo);
  if (!data) notFound();
  return (
    <div className="flex flex-col gap-4">
      <p className="font-mono font-semibold">{data.issue_no}</p>
      <p>กิจกรรม / แคมเปญ: {data.activity_ref ?? "-"}</p>
      <ShipmentProofs issueId={data.id} proofs={data.proofs} />
    </div>
  );
}
export default function PortalProofPage({
  params,
}: {
  params: Promise<{ issueNo: string }>;
}) {
  return (
    <>
      <PageHeader
        title="หลักฐานการส่งมอบ"
        backHref="/portal?tab=shipments"
        backLabel="รายการส่งของ"
      />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Proofs params={params} />
      </Suspense>
    </>
  );
}
