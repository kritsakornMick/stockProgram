// Mirrors private.consumer_clean; the SQL case table is shared by the unit tests.
export function cleanConsumer(
  name?: string | null,
  phone?: string | null,
  email?: string | null,
) {
  const issues: string[] = [];
  const n =
    (name ?? "")
      .trim()
      .replace(
        /^(นางสาว|น\.ส\.?|นาย|นาง|คุณ|ด\.ช\.?|ด\.ญ\.?|Mrs\.?|Miss\.?|Mr\.?|Ms\.?)\s*/i,
        "",
      )
      .replace(/\s+/g, " ")
      .trim() || null;
  if (!n) issues.push("name_missing");
  else if (Array.from(n).length > 200) issues.push("name_too_long");
  let p = (phone ?? "").replace(/[^0-9]/g, "") || null;
  if (p?.startsWith("66")) p = "0" + p.slice(2);
  if (
    (phone ?? "").trim() &&
    (!p || !/^(0[689][0-9]{8}|0[2-7][0-9]{7})$/.test(p))
  ) {
    p = null;
    issues.push("phone_invalid");
  }
  let e = email?.trim().toLowerCase() || null;
  if (e && !/^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(e)) {
    e = null;
    issues.push("email_invalid");
  }
  return {
    name: n,
    phone: p,
    email: e,
    issues,
    valid: !!n && Array.from(n).length <= 200 && !!(p || e),
  };
}
export function maskConsumer(
  value: string | null,
  kind: "name" | "phone" | "email",
) {
  if (!value) return null;
  if (kind === "phone") return value.slice(0, 2) + "x-xxx-" + value.slice(-4);
  if (kind === "email") return value.slice(0, 1) + "***@" + value.split("@")[1];
  return Array.from(value).slice(0, 2).join("") + "***";
}
export type ColumnMapping = { name: number; phone: number; email: number };
export function mapConsumerRows(
  table: readonly string[][],
  mapping: ColumnMapping,
) {
  const cols = Object.values(mapping).filter((x) => x >= 0);
  if (
    mapping.name < 0 ||
    (mapping.phone < 0 && mapping.email < 0) ||
    new Set(cols).size !== cols.length ||
    cols.some((x) => !Number.isInteger(x))
  )
    throw Error("กรุณาเลือกคอลัมน์ชื่อและข้อมูลติดต่อโดยไม่ซ้ำกัน");
  if (table.length < 2 || table.length > 20001)
    throw Error("ไฟล์ต้องมีข้อมูล 1–20,000 แถว");
  return table.slice(1).map((row, i) => ({
    row_no: i + 1,
    name: row[mapping.name] ?? "",
    phone: row[mapping.phone] ?? "",
    email: row[mapping.email] ?? "",
  }));
}
export function chunkConsumerRows<T>(rows: readonly T[], size = 2000): T[][] {
  if (!Number.isInteger(size) || size < 1 || size > 2000)
    throw Error("ขนาดชุดไม่ถูกต้อง");
  const result: T[][] = [];
  let chunk: T[] = [];
  let bytes = 2;
  const encoder = new TextEncoder();
  for (const row of rows) {
    const length = encoder.encode(JSON.stringify(row) ?? "").length + 1;
    if (chunk.length && (chunk.length >= size || bytes + length > 650000)) {
      result.push(chunk);
      chunk = [];
      bytes = 2;
    }
    chunk.push(row);
    bytes += length;
  }
  if (chunk.length) result.push(chunk);
  return result;
}
