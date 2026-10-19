import "server-only";

import { toPortalShipment } from "@/features/portal/queries";
import { loadPortalShipmentEvents } from "@/features/shipments/events";
import type { ShipmentEventView } from "@/features/shipments/timeline";
import { createGuardedClient, type AppRole } from "@/lib/auth";
import { logger } from "@/lib/logger";
import {
  shipmentLineExtras,
  toShipmentDetailLines,
  type PortalShipmentLine,
} from "./detail";
import type { PortalShipmentRow } from "./export-columns";
import type { ProofItem } from "./proof-file";

export async function loadShipmentProofs(
  id: string,
  roles: readonly AppRole[] = ["admin", "staff"],
): Promise<ProofItem[] | null> {
  const db = await createGuardedClient(roles);
  const { data, error } = await db
    .from("shipment_proofs")
    .select("id,content_type,note,created_at")
    .eq("issue_id", id)
    .order("created_at")
    .order("id");
  if (error) {
    logger.error("shipments.proofs_read_failed", error);
    return null;
  }
  return data.map((row) => ({
    id: row.id,
    contentType: row.content_type,
    note: row.note,
    createdAt: row.created_at,
  }));
}

export type PortalShipmentDetail = {
  id: string;
  issueNo: string;
  activityRef: string | null;
  // The row the shipments tab shows (recipient, carrier, status, items); null if it could not be
  // read, in which case the page still shows the proofs.
  shipment: PortalShipmentRow | null;
  // The lines with their lot and BBD; null if they could not be read.
  lines: PortalShipmentLine[] | null;
  note: string | null;
  deliveryDocNo: string | null;
  proofs: ProofItem[] | null;
  // The shipment history (shipment_events) for the timeline; null if it could not be read.
  events: ShipmentEventView[] | null;
};

// One shipment of the signed-in customer for the portal shipment page. Everything comes through the
// customer's own client: row-level security on outbound_issues and the portal functions (which take
// the customer from the session) return only this customer's shipments, and the same fields the
// shipments tab and the shipment report already show. Another customer's number is "not found".
export async function loadPortalShipmentDetail(
  issueNo: string,
): Promise<PortalShipmentDetail | null> {
  const db = await createGuardedClient(["customer"]);
  const { data, error } = await db
    .from("outbound_issues")
    .select("id,issue_no,activity_ref")
    .eq("issue_no", issueNo)
    .not("recipient_name", "is", null)
    .maybeSingle();
  if (error) {
    logger.error("portal.shipment_proof_read_failed", error);
    throw new Error("อ่านรายการส่งไม่สำเร็จ");
  }
  if (!data) return null;

  const [found, proofs, events] = await Promise.all([
    db.rpc("portal_shipments", { p_search: issueNo, p_limit: 50 }),
    loadShipmentProofs(data.id, ["customer"]),
    loadPortalShipmentEvents(issueNo),
  ]);
  if (found.error) logger.error("portal.shipment_read_failed", found.error);
  const row = found.data?.find((item) => item.issue_no === issueNo);
  const shipment = row ? toPortalShipment(row) : null;

  let lines: PortalShipmentLine[] | null = null;
  let extras: { note: string | null; deliveryDocNo: string | null } = {
    note: null,
    deliveryDocNo: null,
  };
  if (shipment) {
    // The report leaves out cancelled shipments unless that status is asked for.
    const result = await db.rpc("portal_shipment_lines", {
      p_search: issueNo,
      p_status: shipment.status,
      p_limit: 200,
    });
    if (result.error) {
      logger.error("portal.shipment_lines_read_failed", result.error);
    } else {
      lines = toShipmentDetailLines(result.data, issueNo);
      extras = shipmentLineExtras(result.data, issueNo);
    }
  }
  return {
    id: data.id,
    issueNo: data.issue_no,
    activityRef: data.activity_ref,
    shipment,
    lines,
    note: extras.note,
    deliveryDocNo: extras.deliveryDocNo,
    proofs,
    events,
  };
}
