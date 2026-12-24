import { describe, expect, it } from "vitest";
import {
  buildActivityCsv,
  buildSalesCsv,
  CSV_SCHEMA_VERSION,
  sanitizeCsvCell,
  type SalesCsvRow,
} from "@/modules/reports/csv";

const EXPECTED_HEADER =
  "schemaVersion,invoiceNo,createdAtBangkok,status,cashierName,shiftId,paymentMethod,totalBaht,voidReason";

describe("CSV export helpers", () => {
  it("prefixes output with UTF-8 BOM, uses CRLF, and emits the exact schema header", () => {
    const emptyCsv = buildSalesCsv([]);
    expect(emptyCsv.startsWith("\uFEFF")).toBe(true);
    expect(emptyCsv).toBe(`\uFEFF${EXPECTED_HEADER}`);
    expect(CSV_SCHEMA_VERSION).toBe("1.0");

    const row: SalesCsvRow = {
      schemaVersion: CSV_SCHEMA_VERSION,
      invoiceNo: "INV-20261219-0001",
      createdAtBangkok: "2026-12-19 14:30:00",
      status: "COMPLETED",
      cashierName: "สมชาย",
      shiftId: "shift-001",
      paymentMethod: "CASH",
      totalBaht: "165.00",
      voidReason: null,
    };

    const csv = buildSalesCsv([row]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(EXPECTED_HEADER);
    expect(lines[1]).toBe(
      "1.0,INV-20261219-0001,2026-12-19 14:30:00,COMPLETED,สมชาย,shift-001,CASH,165.00,",
    );
  });

  it("preserves Thai glyphs cleanly without corruption", () => {
    expect(sanitizeCsvCell("เค้กใบเตยชิฟฟ่อน")).toBe("เค้กใบเตยชิฟฟ่อน");
    expect(sanitizeCsvCell("สมชาย")).toBe("สมชาย");

    const csv = buildSalesCsv([
      {
        schemaVersion: CSV_SCHEMA_VERSION,
        invoiceNo: "INV-TH-001",
        createdAtBangkok: "2026-12-19 15:00:00",
        status: "VOIDED",
        cashierName: "สมชาย",
        shiftId: "shift-th-1",
        paymentMethod: "CASH",
        totalBaht: "250.50",
        voidReason: "ลูกค้ายกเลิก เค้กใบเตยชิฟฟ่อน",
      },
    ]);

    expect(csv).toContain("สมชาย");
    expect(csv).toContain("เค้กใบเตยชิฟฟ่อน");
    expect(csv).toContain("ลูกค้ายกเลิก เค้กใบเตยชิฟฟ่อน");
  });

  it("applies RFC 4180 quoting for commas, double quotes, and newlines", () => {
    expect(sanitizeCsvCell("Cake, Large")).toBe('"Cake, Large"');
    expect(sanitizeCsvCell('Special "VIP" order')).toBe(
      '"Special ""VIP"" order"',
    );
    expect(sanitizeCsvCell("Line 1\nLine 2")).toBe('"Line 1\nLine 2"');
    expect(sanitizeCsvCell("Line 1\r\nLine 2")).toBe('"Line 1\r\nLine 2"');
    expect(sanitizeCsvCell("plain")).toBe("plain");
    expect(sanitizeCsvCell(null)).toBe("");
    expect(sanitizeCsvCell(undefined)).toBe("");
    expect(sanitizeCsvCell(42)).toBe("42");
  });

  it("neutralizes CSV formula injection payloads with a leading apostrophe", () => {
    const payloads: Array<{ input: string; expected: string }> = [
      { input: "=SUM(A1:A2)", expected: "'=SUM(A1:A2)" },
      { input: "+1+1", expected: "'+1+1" },
      { input: "-2+3", expected: "'-2+3" },
      { input: "@cmd", expected: "'@cmd" },
      { input: "\t=1", expected: "'\t=1" },
      { input: "\r=1", expected: "\"'\r=1\"" },
      { input: "  =cmd", expected: "'  =cmd" },
    ];

    for (const { input, expected } of payloads) {
      expect(sanitizeCsvCell(input)).toBe(expected);
    }

    const csv = buildSalesCsv([
      {
        schemaVersion: CSV_SCHEMA_VERSION,
        invoiceNo: "INV-INJ-001",
        createdAtBangkok: "2026-12-19 16:00:00",
        status: "VOIDED",
        cashierName: "=SUM(A1:A2)",
        shiftId: "shift-inj-1",
        paymentMethod: "CASH",
        totalBaht: "100.00",
        voidReason: "  =cmd|' /C calc'!A0",
      },
    ]);

    const dataRow = csv.slice(1).split("\r\n")[1];
    expect(dataRow).toContain("'=SUM(A1:A2)");
    expect(dataRow).toContain("'  =cmd|' /C calc'!A0");
  });
});

it("protects activity text, leaves unknown profit empty and enforces the exact export limit", () => {
  const data = {
    soldMinor: 1, refundMinor: 2, netMinor: -1, byDay: [], drawers: [],
    cost: { knownLines: 0, unknownLines: 1, profitMinor: null, marginPercent: null,
      knownCostMinor: "0", basis: null, effectiveAt: null },
    stock: [{ sku: "@SKU", name: "=cake", reserved: 1, onHand: 2, available: 1 }],
    demand: { pending: 1, ready: 0, unallocated: 0, allocated: 0, plannedUnits: 2, producedUnits: 0, wasteUnits: 0, lossMinor: "0" },
  };
  const build = (limit: number) => buildActivityCsv(data, "2026-10-01", "2026-10-02", limit);
  const { csv, rowCount } = build(5000);
  expect(csv).toContain("stock_now,'@SKU,name,'=cake");
  expect(csv).toContain("profitMinor,\r\n");
  expect(build(rowCount).csv).toBe(csv);
  expect(() => build(rowCount - 1)).toThrow(/limit/);
});
