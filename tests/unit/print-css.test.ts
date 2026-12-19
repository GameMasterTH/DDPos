import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function extractBlock(css: string, headerPattern: RegExp): string {
  const match = headerPattern.exec(css);
  if (!match || match.index === undefined) {
    throw new Error(`Block not found for pattern: ${headerPattern}`);
  }

  const openBraceIndex = css.indexOf("{", match.index);
  if (openBraceIndex === -1) {
    throw new Error(`Opening brace not found for pattern: ${headerPattern}`);
  }

  let depth = 0;
  for (let i = openBraceIndex; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openBraceIndex + 1, i);
      }
    }
  }

  throw new Error(`Closing brace not found for pattern: ${headerPattern}`);
}

describe("Print CSS overflow regression", () => {
  const globalsCss = readFileSync(
    path.resolve(process.cwd(), "app/globals.css"),
    "utf8",
  );
  const printBlock = extractBlock(globalsCss, /@media\s+print\s*\{/);

  it("overrides max-height and overflow on #receipt inside @media print", () => {
    const receiptRule = extractBlock(printBlock, /#receipt\s*\{/);

    expect(receiptRule).toMatch(/max-height\s*:\s*none\s*!important\s*;/);
    expect(receiptRule).toMatch(/overflow\s*:\s*visible\s*!important\s*;/);
  });

  it("ensures .print-overlay does not clip tall receipts when printing", () => {
    const overlayRule = extractBlock(printBlock, /\.print-overlay\s*\{/);

    expect(overlayRule).toMatch(/overflow\s*:\s*visible\s*!important\s*;/);
  });

  it("retains A4 @page rule for current baseline", () => {
    const pageRule = extractBlock(printBlock, /@page\s*\{/);

    expect(pageRule).toMatch(/size\s*:\s*A4\s*;/);
  });

  it('sets width: 72mm for #receipt[data-paper-size="80mm"]', () => {
    const rule80mm = extractBlock(
      printBlock,
      /#receipt\[data-paper-size=["']80mm["']\]\s*\{/,
    );

    expect(rule80mm).toMatch(/width\s*:\s*72mm\s*;/);
  });

  it('sets width: 48mm for #receipt[data-paper-size="58mm"]', () => {
    const rule58mm = extractBlock(
      printBlock,
      /#receipt\[data-paper-size=["']58mm["']\]\s*\{/,
    );

    expect(rule58mm).toMatch(/width\s*:\s*48mm\s*;/);
  });

  it("prevents page breaks inside #receipt .receipt-item", () => {
    const itemRule = extractBlock(printBlock, /#receipt\s+\.receipt-item\s*\{/);

    expect(itemRule).toMatch(/break-inside\s*:\s*avoid\s*;/);
  });

  it("sets overflow-wrap: anywhere on #receipt", () => {
    const receiptRule = extractBlock(printBlock, /#receipt\s*\{/);

    expect(receiptRule).toMatch(/overflow-wrap\s*:\s*anywhere\s*;/);
  });
});
