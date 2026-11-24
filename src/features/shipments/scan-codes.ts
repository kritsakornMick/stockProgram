import { isTrackingNo } from "@/lib/carriers";
import { cleanScan } from "@/lib/qr";

// Reading what the dispatch scan screen receives. A scanned value is untrusted: it is cleaned,
// matched against the one shape it may have, and the server checks it again.

const ISSUE_NO = /^GI-[0-9]{8}-[0-9]+$/;

// The shipment slip: a QR or barcode holding the issue number (GI-20261020-0001). Null when the
// value is anything else (then it is a search text or a tracking number).
export function parseIssueNoScan(raw: string): string | null {
  const code = cleanScan(raw);
  return ISSUE_NO.test(code) ? code : null;
}

// The label's tracking barcode. Spaces inside the code are dropped (some printers add them);
// letters are upper-cased. Null when the result is not a tracking number (3 to 40 letters, digits
// and dashes).
export function parseTrackingScan(raw: string): string | null {
  const code = cleanScan(raw).replace(/\s+/g, "");
  return isTrackingNo(code) ? code : null;
}
