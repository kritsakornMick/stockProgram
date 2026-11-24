import { exportShipmentLines } from "@/features/shipments/line-export";
export async function GET(request: Request) {
  return exportShipmentLines(request, false);
}
