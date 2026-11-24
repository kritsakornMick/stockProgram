import ExcelJS from "exceljs";

import { CARRIERS, isTrackingNo, type CarrierCode } from "@/lib/carriers";
import { readTableFile } from "@/lib/table-file";

// The tracking number file (นำเข้าเลขพัสดุ): one parcel per row, with the issue number printed on the
// slip (เลขที่รายการ), the carrier (ขนส่ง, a code or a name; may be left empty when a default
// carrier is chosen on the screen) and the number from the label (เลขพัสดุ). The server parses the
// file on every request and the database checks the rows again (import_shipment_tracking).

export const MAX_TRACKING_ROWS = 2000;

type FieldKey = "issueNo" | "carrier" | "tracking";

const ALIASES: Record<string, FieldKey> = {
  เลขที่รายการ: "issueNo",
  เลขที่รายการส่ง: "issueNo",
  เลขที่: "issueNo",
  เลขที่ใบปะหน้า: "issueNo",
  issue_no: "issueNo",
  "issue no": "issueNo",
  issue: "issueNo",
  ขนส่ง: "carrier",
  บริษัทขนส่ง: "carrier",
  carrier: "carrier",
  เลขพัสดุ: "tracking",
  เลขติดตาม: "tracking",
  เลขแทรคกิ้ง: "tracking",
  tracking: "tracking",
  tracking_no: "tracking",
  "tracking no": "tracking",
  "tracking number": "tracking",
};

export const TRACKING_TEMPLATE_COLUMNS: {
  key: FieldKey;
  title: string;
  width: number;
}[] = [
  { key: "issueNo", title: "เลขที่รายการ", width: 24 },
  { key: "carrier", title: "ขนส่ง", width: 24 },
  { key: "tracking", title: "เลขพัสดุ", width: 28 },
];

const REQUIRED: [FieldKey, string][] = [
  ["issueNo", "เลขที่รายการ"],
  ["tracking", "เลขพัสดุ"],
];

function headerToKey(header: string): FieldKey | null {
  const text = header.replace(/^﻿/, "").trim().toLowerCase();
  if (text === "") return null;
  const inParens = /\(([a-z_ ]+)\)\s*$/.exec(text);
  const candidate = inParens?.[1]?.trim();
  if (candidate && ALIASES[candidate]) return ALIASES[candidate];
  return ALIASES[text] ?? null;
}

// Other ways people write a carrier in a sheet.
const CARRIER_NAMES: Record<string, CarrierCode> = {
  แฟลช: "FLASH",
  "flash express": "FLASH",
  "j&t": "JT",
  "j&t express": "JT",
  เจแอนด์ที: "JT",
  kerry: "KERRY",
  "kerry express": "KERRY",
  kex: "KERRY",
  เคอรี่: "KERRY",
  ไปรษณีย์: "THAIPOST",
  ไปรษณีย์ไทย: "THAIPOST",
  ems: "THAIPOST",
  "thailand post": "THAIPOST",
  "thai post": "THAIPOST",
  shopee: "SPX",
  "shopee express": "SPX",
  "ninja van": "NINJA",
  ninjavan: "NINJA",
  "best express": "BEST",
  รถบริษัท: "OWN",
};

const BY_NAME = new Map<string, CarrierCode>();
for (const carrier of CARRIERS) {
  BY_NAME.set(carrier.code.toLowerCase(), carrier.code);
  BY_NAME.set(carrier.label.toLowerCase(), carrier.code);
}
for (const [name, code] of Object.entries(CARRIER_NAMES)) {
  BY_NAME.set(name, code);
}

// A carrier code or a (Thai or English) name as typed in the file -> the carrier code, or null when
// it is not a carrier we know. "อื่นๆ" (OTHER) is not accepted: the database keeps a real carrier.
export function resolveCarrier(text: string): CarrierCode | null {
  const code = BY_NAME.get(text.trim().toLowerCase().replace(/\s+/g, " "));
  return code && code !== "OTHER" ? code : null;
}

const ISSUE_NO = /^GI-[0-9]{8}-[0-9]+$/;

export type ParsedTrackingRow = {
  // The row in the file (the header is row 1).
  row: number;
  issueNo: string;
  carrier: CarrierCode | null;
  tracking: string;
  errors: string[];
};

export type TrackingParseOutcome =
  | { ok: false; error: string }
  | { ok: true; rows: ParsedTrackingRow[]; headerErrors: string[] };

export function parseTrackingTable(
  table: string[][],
  options: { defaultCarrier: CarrierCode | null },
): TrackingParseOutcome {
  const header = table[0];
  if (!header || header.every((cell) => cell.trim() === "")) {
    return { ok: false, error: "ไม่พบแถวหัวคอลัมน์ในไฟล์" };
  }
  const columns = new Map<FieldKey, number>();
  header.forEach((title, index) => {
    const key = headerToKey(title);
    if (key && !columns.has(key)) columns.set(key, index);
  });
  const headerErrors = REQUIRED.filter(([key]) => !columns.has(key)).map(
    ([, title]) => `ไม่พบคอลัมน์ ${title}`,
  );
  if (headerErrors.length > 0) return { ok: true, rows: [], headerErrors };

  const dataRows: { row: number; cells: string[] }[] = [];
  for (let index = 1; index < table.length; index++) {
    const cells = table[index] ?? [];
    if (cells.every((cell) => cell.trim() === "")) continue;
    dataRows.push({ row: index + 1, cells });
  }
  if (dataRows.length > MAX_TRACKING_ROWS) {
    return {
      ok: false,
      error: `ไฟล์มีมากกว่า ${MAX_TRACKING_ROWS.toLocaleString("th-TH")} แถว กรุณาแบ่งไฟล์`,
    };
  }

  const cell = (cells: string[], key: FieldKey): string => {
    const index = columns.get(key);
    return index === undefined ? "" : (cells[index] ?? "").trim();
  };

  const rows = dataRows.map(({ row, cells }): ParsedTrackingRow => {
    const errors: string[] = [];
    const issueNo = cell(cells, "issueNo").toUpperCase();
    // Spaces inside a number are dropped (a copied label often has them).
    const tracking = cell(cells, "tracking").replace(/\s+/g, "").toUpperCase();
    const carrierText = cell(cells, "carrier");

    if (issueNo === "") errors.push("เลขที่รายการ: กรุณากรอก");
    else if (!ISSUE_NO.test(issueNo)) {
      errors.push("เลขที่รายการ: รูปแบบต้องเป็น GI-ปีเดือนวัน-เลขลำดับ");
    }
    if (tracking === "") errors.push("เลขพัสดุ: กรุณากรอก");
    else if (!isTrackingNo(tracking)) {
      errors.push("เลขพัสดุ: ใช้ได้เฉพาะตัวอักษร ตัวเลข และขีดกลาง (3-40 ตัว)");
    }

    let carrier: CarrierCode | null = null;
    if (carrierText !== "") {
      carrier = resolveCarrier(carrierText);
      if (!carrier) errors.push(`ขนส่ง: ไม่รู้จัก "${carrierText}"`);
    } else if (options.defaultCarrier) {
      carrier = options.defaultCarrier;
    } else {
      errors.push("ขนส่ง: ไม่ได้ระบุในไฟล์ และไม่ได้เลือกขนส่งเริ่มต้น");
    }
    return { row, issueNo, carrier, tracking, errors };
  });
  return { ok: true, rows, headerErrors };
}

export async function parseTrackingFile(
  fileName: string,
  bytes: Uint8Array,
  options: { defaultCarrier: CarrierCode | null },
): Promise<TrackingParseOutcome> {
  const file = await readTableFile(fileName, bytes);
  if (!file.ok) return file;
  return parseTrackingTable(file.table, options);
}

// p_rows of import_shipment_tracking and the file row of each of them ("row N" of the database's
// answer is the position N, from 1, in this list).
export function toTrackingPayload(rows: ParsedTrackingRow[]): {
  payload: { issue_no: string; carrier: string; tracking: string }[];
  fileRows: number[];
} {
  const payload: { issue_no: string; carrier: string; tracking: string }[] = [];
  const fileRows: number[] = [];
  for (const item of rows) {
    if (item.errors.length > 0 || !item.carrier) continue;
    payload.push({
      issue_no: item.issueNo,
      carrier: item.carrier,
      tracking: item.tracking,
    });
    fileRows.push(item.row);
  }
  return { payload, fileRows };
}

const STATUS_THAI: Record<string, string> = {
  delivered: "ถึงผู้รับแล้ว",
  returned: "ตีกลับแล้ว",
  cancelled: "ยกเลิกแล้ว",
};

// A row error of the database in words for the person fixing the file.
export function describeRowError(
  code: string,
  detail: string | undefined,
): string {
  switch (code) {
    case "NOT_FOUND":
      return "ไม่พบเลขที่รายการนี้ในระบบ";
    case "SHIPMENT_INVALID_TRANSITION": {
      const status = detail?.split(" ")[0] ?? "";
      return `รายการนี้${STATUS_THAI[status] ?? "เปลี่ยนสถานะไม่ได้"} แก้เลขพัสดุไม่ได้`;
    }
    case "TRACKING_ALREADY_USED":
      return `เลขพัสดุนี้ถูกใช้แล้วกับรายการ ${detail ?? "อื่น"}`;
    case "VALIDATION_FAILED":
      if (detail?.includes("repeated")) {
        return "เลขที่รายการนี้ซ้ำในไฟล์ (ใส่ได้แถวเดียว)";
      }
      return "ข้อมูลในแถวนี้ไม่ถูกต้อง";
    default:
      return "แถวนี้ไม่ผ่านการตรวจ";
  }
}

export async function buildTrackingTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("เลขพัสดุ");
  sheet.columns = TRACKING_TEMPLATE_COLUMNS.map(({ title, width }) => ({
    header: title,
    width,
  }));
  sheet.addRow(["GI-20261020-0001", "FLASH", "TH0123456789"]);
  sheet.getRow(1).font = { bold: true };
  // Tracking numbers are text: keep leading zeros and never turn a long number into 1E+12.
  for (let column = 1; column <= TRACKING_TEMPLATE_COLUMNS.length; column++) {
    sheet.getColumn(column).numFmt = "@";
  }
  const carriers = workbook.addWorksheet("รหัสขนส่ง");
  carriers.columns = [
    { header: "รหัส", width: 14 },
    { header: "ชื่อขนส่ง", width: 36 },
  ];
  carriers.getRow(1).font = { bold: true };
  for (const carrier of CARRIERS) {
    if (carrier.code !== "OTHER")
      carriers.addRow([carrier.code, carrier.label]);
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
