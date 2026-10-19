import "server-only";

import { createGuardedClient, type AppRole } from "@/lib/auth";
import { logger } from "@/lib/logger";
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

export async function loadPortalShipmentProofs(issueNo: string) {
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
  return { ...data, proofs: await loadShipmentProofs(data.id, ["customer"]) };
}
