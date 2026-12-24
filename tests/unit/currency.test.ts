import { describe, expect, it } from "vitest";
import { formatThb, minorToBahtInput, parseBahtToMinor } from "@/lib/currency";

describe("THB satang currency helpers", () => {
  it("parses baht strings into exact integer satang without float drift", () => {
    expect(parseBahtToMinor("0")).toBe(0);
    expect(parseBahtToMinor("165")).toBe(16500);
    expect(parseBahtToMinor("165.5")).toBe(16550);
    expect(parseBahtToMinor("19.99")).toBe(1999);
    expect(parseBahtToMinor("1,250.75")).toBe(125075);

    expect(parseBahtToMinor("-10")).toBeNull();
    expect(parseBahtToMinor("12.345")).toBeNull();
    expect(parseBahtToMinor("abc")).toBeNull();
    expect(parseBahtToMinor("")).toBeNull();
  });

  it("formats integer satang into THB strings and baht inputs", () => {
    expect(formatThb(0)).toBe("฿0.00");
    expect(formatThb(16500)).toBe("฿165.00");
    expect(formatThb(125075)).toBe("฿1,250.75");
    expect(minorToBahtInput(16550)).toBe("165.50");
    expect(() => formatThb(12.5)).toThrow(/integer/i);
  });

  it("can parse a receipt total above the default limit without extending other price inputs", () => {
    const maxReceiptTotal = 2_000_000_000_000_000;
    expect(parseBahtToMinor("20,000,000,000,000.00")).toBeNull();
    expect(parseBahtToMinor("20,000,000,000,000.00", maxReceiptTotal)).toBe(maxReceiptTotal);
    expect(parseBahtToMinor("20,000,000,000,000.01", maxReceiptTotal)).toBeNull();
  });
});
