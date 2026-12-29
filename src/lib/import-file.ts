import ExcelJS from "exceljs";

import { parseYmd } from "@/lib/report-dates";
import { readTableFile } from "@/lib/table-file";

// Adding many products from one Excel or CSV file, with the number on hand on the first day. The
// headings are Thai, one product per row; a milk product with several expiry dates has one row per date
// (the same code, the same details). The file is all or nothing: with one bad row nothing is saved.

export const MAX_IMPORT_ROWS = 2000;

export type ImportCategory = {
  id: number;
  name: string;
  usesPacks: boolean;
  tracksExpiry: boolean;
};

export type ImportRow = {
  // The row in the file (the headings are row 1).
  row: number;
  categoryId: number;
  code: string;
  name: string;
  barcode: string | null;
  piecesPerPack: number | null;
  piecesPerCarton: number | null;
  tracksExpiry: boolean;
  lowStockAt: number;
  qty: number;
  expiry: string | null;
  note: string | null;
};

export type ImportError = { row: number; message: string };
export type ImportOutcome = { rows: ImportRow[]; errors: ImportError[] };

const COLUMNS = {
  category: "หัวข้อ",
  code: "รหัสสินค้า",
  name: "ชื่อสินค้า",
  barcode: "บาร์โค้ด",
  pack: "จำนวนชิ้นต่อแพ็ค",
  carton: "จำนวนชิ้นต่อลัง",
  tracksExpiry: "เก็บวันหมดอายุ (ใช่/ไม่ใช่)",
  low: "เตือนเมื่อเหลือ (ชิ้น)",
  qty: "ยอดเริ่มต้น (ชิ้น)",
  expiry: "วันหมดอายุ (วว/ดด/ปปปป)",
  note: "หมายเหตุ",
} as const;
type Column = keyof typeof COLUMNS;

const plain = (text: string) => text.toLowerCase().replace(/[\s.&,_-]+/g, "");

// 31/12/2027, 31-12-2570 (Buddhist year), 2027-12-31. Anything else is null.
export function parseThaiDate(text: string): string | null {
  const value = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  const parts = iso
    ? [iso[1], iso[2], iso[3]]
    : local
      ? [local[3], local[2], local[1]]
      : null;
  if (!parts) return null;
  let year = Number(parts[0]);
  if (year >= 2400) year -= 543;
  const ymd = `${year}-${String(parts[1]).padStart(2, "0")}-${String(parts[2]).padStart(2, "0")}`;
  return year >= 2000 && year <= 2100 && parseYmd(ymd) ? ymd : null;
}

function wholeNumber(text: string): number | null {
  const value = text.replace(/,/g, "").trim();
  return /^\d{1,8}(\.0+)?$/.test(value) ? Math.trunc(Number(value)) : null;
}

export function parseImportTable(
  table: string[][],
  categories: readonly ImportCategory[],
): ImportOutcome {
  const errors: ImportError[] = [];
  const header = (table[0] ?? []).map(plain);
  const at = new Map<Column, number>();
  for (const [key, title] of Object.entries(COLUMNS) as [Column, string][]) {
    // The part before the bracket is enough: "เก็บวันหมดอายุ".
    const short = plain(title.replace(/\(.*$/, ""));
    const index = header.findIndex(
      (cell) => cell === plain(title) || cell === short,
    );
    if (index >= 0) at.set(key, index);
  }
  for (const key of ["category", "name"] as const) {
    if (!at.has(key)) {
      errors.push({ row: 1, message: `ไม่พบคอลัมน์ "${COLUMNS[key]}"` });
    }
  }
  if (errors.length > 0) return { rows: [], errors };

  const lines = table
    .map((cells, index) => ({ cells, row: index + 1 }))
    .slice(1)
    .filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
  if (lines.length === 0) {
    return { rows: [], errors: [{ row: 1, message: "ไฟล์ไม่มีรายการสินค้า" }] };
  }
  if (lines.length > MAX_IMPORT_ROWS) {
    return {
      rows: [],
      errors: [
        {
          row: 1,
          message: `ไฟล์มีเกิน ${MAX_IMPORT_ROWS.toLocaleString("th-TH")} แถว กรุณาแบ่งไฟล์`,
        },
      ],
    };
  }

  const rows: ImportRow[] = [];
  for (const { cells, row } of lines) {
    const cell = (key: Column) => {
      const index = at.get(key);
      return index === undefined ? "" : (cells[index] ?? "").trim();
    };
    const bad = (message: string) => errors.push({ row, message });
    const before = errors.length;

    const number = (key: Column, min: number): number | null => {
      const text = cell(key);
      if (text === "") return null;
      const value = wholeNumber(text);
      if (value === null || value < min || value > 10_000_000) {
        bad(`"${COLUMNS[key]}" ต้องเป็นจำนวนเต็มตั้งแต่ ${min} ขึ้นไป`);
        return null;
      }
      return value;
    };

    const category = categories.find(
      (item) => plain(item.name) === plain(cell("category")),
    );
    if (!category) {
      bad(
        `ไม่รู้จักหัวข้อ "${cell("category")}" ต้องเป็น ${categories.map((item) => item.name).join(", ")}`,
      );
      continue;
    }

    const name = cell("name");
    if (name === "") bad("ไม่มีชื่อสินค้า");
    if (name.length > 200) bad("ชื่อสินค้ายาวเกิน 200 ตัวอักษร");
    const code = cell("code").toUpperCase();
    const barcode = cell("barcode").toUpperCase() || null;
    if (code.length > 64) bad("รหัสสินค้ายาวเกิน 64 ตัวอักษร");
    if (barcode && barcode.length > 64) bad("บาร์โค้ดยาวเกิน 64 ตัวอักษร");
    // Excel shows a long number as 8.85E+12 when the column is not text: the digits are already lost.
    if (
      /^\d(\.\d+)?E\+\d+$/.test(barcode ?? "") ||
      /^\d(\.\d+)?E\+\d+$/.test(code)
    ) {
      bad(
        "รหัสหรือบาร์โค้ดถูก Excel ย่อเป็นเลข E+ กรุณาตั้งคอลัมน์เป็นข้อความแล้วพิมพ์ใหม่",
      );
    }

    const piecesPerPack = number("pack", 2);
    const piecesPerCarton = number("carton", 2);
    if (!category.usesPacks && (cell("pack") !== "" || cell("carton") !== "")) {
      bad(`หัวข้อ ${category.name} นับเป็นชิ้นอย่างเดียว ใส่แพ็คหรือลังไม่ได้`);
    }
    if (
      piecesPerPack !== null &&
      piecesPerCarton !== null &&
      piecesPerCarton <= piecesPerPack
    ) {
      bad("จำนวนชิ้นต่อลังต้องมากกว่าต่อแพ็ค");
    }

    const flag = plain(cell("tracksExpiry"));
    let tracksExpiry = category.tracksExpiry;
    if (["ใช่", "yes", "y", "1", "true"].includes(flag)) tracksExpiry = true;
    else if (["ไม่ใช่", "ไม่", "no", "n", "0", "false"].includes(flag)) {
      tracksExpiry = false;
    } else if (flag !== "") {
      bad(`"${COLUMNS.tracksExpiry}" ให้ใส่ ใช่ หรือ ไม่ใช่`);
    }

    const qty = number("qty", 0) ?? 0;
    const expiryText = cell("expiry");
    const expiry = expiryText === "" ? null : parseThaiDate(expiryText);
    if (expiryText !== "" && expiry === null) {
      bad(`อ่านวันหมดอายุ "${expiryText}" ไม่ได้ ให้ใส่แบบ 31/12/2027`);
    }
    if (tracksExpiry && qty > 0 && expiryText === "") {
      bad("สินค้านี้เก็บวันหมดอายุ และมียอดเริ่มต้น จึงต้องใส่วันหมดอายุ");
    }
    const note = cell("note") || null;
    if (note && note.length > 500) bad("หมายเหตุยาวเกิน 500 ตัวอักษร");

    const lowStockAt = number("low", 0) ?? 0;
    if (errors.length > before) continue;
    rows.push({
      row,
      categoryId: category.id,
      code,
      name,
      barcode,
      piecesPerPack,
      piecesPerCarton,
      tracksExpiry,
      lowStockAt,
      qty,
      expiry: tracksExpiry ? expiry : null,
      note,
    });
  }

  // The same code twice is one product with several expiry dates; its details must agree.
  const byCode = new Map<string, ImportRow>();
  const barcodes = new Map<string, ImportRow>();
  for (const item of rows) {
    const first = item.code === "" ? undefined : byCode.get(item.code);
    if (first) {
      const same =
        first.categoryId === item.categoryId &&
        first.name === item.name &&
        first.barcode === item.barcode &&
        first.piecesPerPack === item.piecesPerPack &&
        first.piecesPerCarton === item.piecesPerCarton &&
        first.tracksExpiry === item.tracksExpiry;
      if (!same || !item.tracksExpiry) {
        errors.push({
          row: item.row,
          message: `รหัส ${item.code} ซ้ำกับแถว ${first.row}`,
        });
      }
      continue;
    }
    if (item.code !== "") byCode.set(item.code, item);
    if (item.barcode) {
      const other = barcodes.get(item.barcode);
      if (other) {
        errors.push({
          row: item.row,
          message: `บาร์โค้ด ${item.barcode} ซ้ำกับแถว ${other.row}`,
        });
      }
      barcodes.set(item.barcode, item);
    }
  }
  errors.sort((a, b) => a.row - b.row);
  return { rows, errors };
}

export async function parseImportFile(
  fileName: string,
  bytes: Uint8Array,
  categories: readonly ImportCategory[],
): Promise<ImportOutcome> {
  const file = await readTableFile(fileName, bytes);
  if (!file.ok) return { rows: [], errors: [{ row: 1, message: file.error }] };
  return parseImportTable(file.table, categories);
}

export async function buildImportTemplate(
  categories: readonly ImportCategory[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("สินค้า");
  const keys = Object.keys(COLUMNS) as Column[];
  sheet.columns = keys.map((key) => ({
    header: COLUMNS[key],
    width: key === "name" ? 40 : Math.max(COLUMNS[key].length + 2, 16),
    // Codes, barcodes and dates stay exactly as typed.
    style: {
      numFmt: ["code", "barcode", "expiry"].includes(key) ? "@" : "General",
    },
  }));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const example = (values: Partial<Record<Column, string | number>>) =>
    sheet.addRow(keys.map((key) => values[key] ?? ""));
  example({
    category: "Product Complaints",
    code: "MILK-001",
    name: "ตัวอย่าง นมผง 600 กรัม (ลบแถวนี้ก่อนใช้งาน)",
    barcode: "8850000000017",
    pack: 6,
    carton: 24,
    tracksExpiry: "ใช่",
    low: 48,
    qty: 120,
    expiry: "31/12/2027",
  });
  example({
    category: "Premium Toy",
    name: "ตัวอย่าง ตุ๊กตา ไม่ใส่รหัส ระบบจะตั้งให้ (ลบแถวนี้ก่อนใช้งาน)",
    qty: 50,
  });
  for (let row = 2; row <= 500; row++) {
    sheet.getCell(row, 1).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [`"${categories.map((item) => item.name).join(",")}"`],
    };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
