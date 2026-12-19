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
});
