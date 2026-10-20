import ExcelJS from "exceljs";
import { escapeCell, formatGeneratedAt } from "@/lib/excel";
import { CHANNELS, type ConsumerExport, type ConsumerFilters } from "./types";

export async function buildConsumerWorkbook(
  data: ConsumerExport,
  filters: ConsumerFilters,
  revealed: boolean,
) {
  const wb = new ExcelJS.Workbook();
  wb.calcProperties.fullCalcOnLoad = true;
  const title = (name: string, headers: string[]) => {
    const sheet = wb.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: 5 }],
    });
    sheet.addRow([name]);
    sheet.addRow([
      escapeCell(
        `${filters.from} – ${filters.to} · ${filters.channel ? CHANNELS[filters.channel] : "ทุกช่องทาง"} · ${filters.tag ?? "ทุกแคมเปญ"}`,
      ),
    ]);
    sheet.addRow([`สร้างเมื่อ ${formatGeneratedAt(new Date())}`]);
    sheet.addRow([
      revealed
        ? "ข้อมูลส่วนบุคคลเต็ม — เปิดเผยตามเหตุผลและบันทึกแล้ว"
        : "ปิดชื่อและข้อมูลติดต่อ — ส่งออกตามเหตุผลและบันทึกแล้ว",
    ]);
    sheet.addRow(headers).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(5).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF146B66" },
    };
    headers.forEach((_, i) => {
      sheet.getColumn(i + 1).width = i === 0 ? 25 : 20;
    });
    sheet.autoFilter = {
      from: { row: 5, column: 1 },
      to: { row: 5, column: headers.length },
    };
    return sheet;
  };
  const add = (sheet: ExcelJS.Worksheet, row: unknown[]) =>
    sheet.addRow(row.map(escapeCell));
  const total = (sheet: ExcelJS.Worksheet, label: string, cols: number[]) => {
    const end = sheet.rowCount;
    const r = sheet.addRow([label]);
    r.font = { bold: true };
    for (const i of cols) {
      const col = sheet.getColumn(i).letter;
      r.getCell(i).value = {
        formula: end >= 6 ? `SUM(${col}6:${col}${end})` : "0",
      };
      r.getCell(i).numFmt = "#,##0";
    }
    return r;
  };
  const channels = title("สรุปตามช่องทาง", [
    "ช่องทางแรก",
    "ประเภท",
    "สมาชิก",
    "สัดส่วน",
  ]);
  for (const c of data.report.channels)
    add(channels, [
      CHANNELS[c.channel],
      c.channel_type,
      c.members,
      data.report.summary.active ? c.members / data.report.summary.active : 0,
    ]).getCell(4).numFmt = "0.0%";
  total(channels, "รวม", [3]);
  for (const kind of ["online", "offline"]) {
    const row = channels.addRow([kind]);
    row.getCell(3).value = {
      formula: data.report.channels.length
        ? `SUMIF(B6:B${5 + data.report.channels.length},A${row.number},C6:C${5 + data.report.channels.length})`
        : "0",
    };
  }
  const campaigns = title("แยกตามแคมเปญ", [
    "แคมเปญ",
    "ประเภท",
    "ช่องทาง",
    "เริ่ม",
    "สิ้นสุด",
    "รับเข้า",
    "ใหม่",
    "อัปเดต",
    "ซ้ำรวมแล้ว",
    "ข้อมูลเสีย",
    "ข้าม",
    "% ใช้ได้",
  ]);
  for (const c of data.report.campaigns) {
    const r = add(campaigns, [
      c.name,
      c.channel_type,
      CHANNELS[c.channel],
      c.starts_on,
      c.ends_on,
      c.received,
      c.new,
      c.updated,
      c.duplicates,
      c.invalid,
      c.skipped,
    ]);
    r.getCell(12).value = {
      formula: `IFERROR((F${r.number}-J${r.number})/F${r.number},0)`,
      result: (c.valid_percent ?? 0) / 100,
    };
    r.getCell(12).numFmt = "0.0%";
  }
  const ct = total(campaigns, "รวม", [6, 7, 8, 9, 10, 11]);
  ct.getCell(12).value = {
    formula: `IFERROR((F${ct.number}-J${ct.number})/F${ct.number},0)`,
  };
  ct.getCell(12).numFmt = "0.0%";
  campaigns.addRow([]);
  add(campaigns, [
    "งานประมวลผลรายเดือน",
    "รับเข้า",
    "ใหม่",
    "อัปเดต",
    "รวมซ้ำ",
    "เสีย",
    "ข้าม",
    "คีย์เพิ่ม",
    "คีย์แก้",
  ]);
  for (const p of data.report.processing)
    add(campaigns, [
      p.month,
      p.received,
      p.new,
      p.updated,
      p.duplicates,
      p.invalid,
      p.skipped,
      p.key_in_added,
      p.key_in_edited,
    ]);
  campaigns.addRow([]);
  add(campaigns, [
    "คุณภาพรายชุด",
    "รับเข้า",
    "ใหม่",
    "อัปเดต",
    "รวมซ้ำ",
    "เสีย",
    "ข้าม",
    "เบอร์ผิด",
    "อีเมลผิด",
    "ไม่มีชื่อ",
    "ชื่อคล้าย",
    "% ใช้ได้",
  ]);
  for (const b of data.report.batches) {
    const r = add(campaigns, [
      b.batch_no,
      b.received,
      b.new,
      b.updated,
      b.duplicates,
      b.invalid,
      b.skipped,
      b.phone_invalid,
      b.email_invalid,
      b.name_missing,
      b.similar_name,
    ]);
    r.getCell(12).value = {
      formula: `IFERROR((B${r.number}-F${r.number})/B${r.number},0)`,
    };
    r.getCell(12).numFmt = "0.0%";
  }
  const monthly = title("สมาชิกใหม่รายเดือน", [
    "เดือน",
    "Online",
    "Offline",
    "รวม",
  ]);
  for (const m of data.report.months) {
    const r = add(monthly, [m.month, m.online, m.offline]);
    r.getCell(4).value = {
      formula: `SUM(B${r.number}:C${r.number})`,
      result: m.online + m.offline,
    };
  }
  total(monthly, "รวม", [2, 3, 4]);
  const members = title("รายชื่อสมาชิก", [
    "รหัสสมาชิก",
    "ชื่อ",
    "โทรศัพท์",
    "อีเมล",
    "ช่องทางแรก",
    "ประเภท",
    "ทุกช่องทาง",
    "จำนวนช่องทาง",
    "แคมเปญ",
    "สมัครเมื่อ",
    "แก้ไขเมื่อ",
  ]);
  for (const m of data.members)
    add(members, [
      m.member_no,
      m.full_name,
      m.phone,
      m.email,
      CHANNELS[m.first_channel],
      m.first_channel_type,
      m.channels.map((c) => CHANNELS[c]).join(", "),
      m.channels.length,
      m.tags.map((t) => t.name).join(", "),
      m.created_at,
      m.updated_at,
    ]);
  const mr = members.addRow(["จำนวนสมาชิก"]);
  mr.getCell(2).value = {
    formula: data.members.length ? `COUNTA(A6:A${mr.number - 1})` : "0",
    result: data.members.length,
  };
  const journey = title("เส้นทางสมาชิก", [
    "รหัสสมาชิก",
    "วันเวลา",
    "ประเภท",
    "ช่องทาง",
    "แคมเปญ",
    "ผล",
    "ฟิลด์ที่เปลี่ยน",
  ]);
  for (const t of data.journey)
    add(journey, [
      t.member_no,
      t.occurred_at,
      t.channel_type,
      CHANNELS[t.channel],
      t.campaign,
      t.result,
      t.changed_fields.join(", "),
    ]);
  for (const sheet of wb.worksheets) {
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        cell.font = { name: "Sarabun", size: 11, ...cell.font };
        cell.alignment = { vertical: "middle", wrapText: true };
      }),
    );
    sheet.getRow(1).font = { name: "Sarabun", size: 16, bold: true };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
