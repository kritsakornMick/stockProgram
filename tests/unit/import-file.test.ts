import { describe, expect, it } from "vitest";

import {
  buildImportTemplate,
  parseImportFile,
  parseImportTable,
  parseThaiDate,
  type ImportCategory,
} from "@/lib/import-file";

const CATEGORIES: ImportCategory[] = [
  { id: 1, name: "Product Complaints", usesPacks: true, tracksExpiry: true },
  { id: 2, name: "Premium Toy", usesPacks: false, tracksExpiry: false },
  { id: 3, name: "Box.Envelope", usesPacks: false, tracksExpiry: false },
];
const HEAD = [
  "หัวข้อ",
  "รหัสสินค้า",
  "ชื่อสินค้า",
  "บาร์โค้ด",
  "จำนวนชิ้นต่อแพ็ค",
  "จำนวนชิ้นต่อลัง",
  "ยอดเริ่มต้น (ชิ้น)",
  "วันหมดอายุ",
];
const parse = (...rows: string[][]) =>
  parseImportTable([HEAD, ...rows], CATEGORIES);

describe("parseThaiDate", () => {
  it.each([
    ["31/12/2027", "2027-12-31"],
    ["1/2/2570", "2027-02-01"],
    ["31-12-2027", "2027-12-31"],
    ["2027-12-31", "2027-12-31"],
    ["31/02/2027", null],
    ["12/2027", null],
    ["soon", null],
  ])("reads %s as %s", (text, expected) => {
    expect(parseThaiDate(text)).toBe(expected);
  });
});

describe("parseImportTable", () => {
  it("reads a good row, and finds a heading written another way", () => {
    const { rows, errors } = parse(
      [
        "product complaints",
        "a-1",
        "นม",
        "885",
        "6",
        "24",
        "1,200",
        "31/12/2570",
      ],
      ["Box Envelope", "", "กล่อง", "", "", "", "", ""],
    );
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({
      row: 2,
      categoryId: 1,
      code: "A-1",
      piecesPerPack: 6,
      piecesPerCarton: 24,
      tracksExpiry: true,
      qty: 1200,
      expiry: "2027-12-31",
    });
    expect(rows[1]).toMatchObject({ categoryId: 3, code: "", qty: 0 });
  });

  it.each([
    [["ไม่มี", "", "ก", "", "", "", "", ""], "ไม่รู้จักหัวข้อ"],
    [["Premium Toy", "", "", "", "", "", "", ""], "ไม่มีชื่อสินค้า"],
    [["Premium Toy", "", "ก", "", "6", "", "", ""], "นับเป็นชิ้นอย่างเดียว"],
    [["Premium Toy", "", "ก", "", "", "", "1.5", ""], "จำนวนเต็ม"],
    [["Premium Toy", "", "ก", "8.85E+12", "", "", "", ""], "E+"],
    [["Product Complaints", "", "ก", "", "", "", "5", ""], "ต้องใส่วันหมดอายุ"],
    [["Product Complaints", "", "ก", "", "", "", "5", "พรุ่งนี้"], "ไม่ได้"],
    [["Product Complaints", "", "ก", "", "24", "6", "", ""], "มากกว่าต่อแพ็ค"],
  ])("refuses %j", (row, message) => {
    const { errors } = parse(row);
    expect(errors[0]?.row).toBe(2);
    expect(errors.map((error) => error.message).join()).toContain(message);
  });

  it("allows one milk product on several rows, one per expiry date, and nothing else twice", () => {
    const milk = (qty: string, date: string, name = "นม") => [
      "Product Complaints",
      "M1",
      name,
      "",
      "",
      "",
      qty,
      date,
    ];
    expect(parse(milk("5", "1/1/2030"), milk("5", "1/2/2030")).errors).toEqual(
      [],
    );
    expect(
      parse(milk("5", "1/1/2030"), milk("5", "1/2/2030", "คนละชื่อ")).errors,
    ).toHaveLength(1);
    const toy = ["Premium Toy", "T1", "ตุ๊กตา", "", "", "", "5", ""];
    expect(parse(toy, toy).errors).toEqual([
      { row: 3, message: "รหัส T1 ซ้ำกับแถว 2" },
    ]);
  });

  it("names a missing column", () => {
    const { errors } = parseImportTable([["ชื่อสินค้า"], ["ก"]], CATEGORIES);
    expect(errors[0]?.message).toContain("หัวข้อ");
  });
});

it("the example file can be filled in and read back", async () => {
  const file = await buildImportTemplate(CATEGORIES);
  const { rows, errors } = await parseImportFile(
    "template.xlsx",
    file,
    CATEGORIES,
  );
  expect(errors).toEqual([]);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ piecesPerCarton: 24, expiry: "2027-12-31" });
});
