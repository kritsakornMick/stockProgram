import type { Metadata } from "next";

import { PageHeader } from "@/components/page-header";
import { TrackingImportWizard } from "@/features/shipments/components/tracking-import-wizard";

export const metadata: Metadata = {
  title: "นำเข้าเลขพัสดุ · Pinnacle Express",
};

export default function TrackingImportPage() {
  return (
    <>
      <PageHeader
        title="นำเข้าเลขพัสดุ"
        description="ผูกเลขพัสดุจากไฟล์ที่โปรแกรมพิมพ์ป้ายขนส่งสร้างไว้ เข้ากับรายการส่งตามเลขที่รายการ"
        backHref="/shipments"
        backLabel="ส่งของออก"
      />
      <TrackingImportWizard />
    </>
  );
}
