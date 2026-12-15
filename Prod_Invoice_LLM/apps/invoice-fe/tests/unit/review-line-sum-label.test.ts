// =============================================================================
// FILE: tests/unit/review-line-sum-label.test.ts
// FEATURE: Auditor Review Console — Line Items panel. FE Gap 743.
//
// THE DEFECT CLASS: a sum of line amounts labelled (and saved) as the invoice's
// subtotal without checking that the lines are pre-tax. On an invoice whose
// Amount column includes tax the sum is the grand total.
//
// The assertions are properties over generated invoices, not one invoice's
// figures: whatever the vendor, currency, tax rate or number of lines, the sum
// is called "Subtotal" only when it equals the stored subtotal.
// =============================================================================

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { LINE_SUM_LABEL, lineSumBasis, sumLineAmounts } from "@/lib/lineItemsTotal";

// [pre-tax line amounts, tax rate %] — unrelated shapes: one line, many lines,
// decimals that do not add cleanly in binary floating point, a large invoice.
const SHAPES: Array<[number[], number]> = [
  [[5760, 23750, 12600, 21200, 5400], 13.7],
  [[100], 18],
  [[0.1, 0.2, 0.3], 5],
  [[1234.56, 7890.12, 45.67], 8.25],
  [[999999.99, 0.01], 20],
  [[19.99, 19.99, 19.99, 19.99, 19.99, 19.99, 19.99], 12],
];

const round2 = (n: number) => Math.round(n * 100) / 100;

describe("FE Gap 743 — the line sum is named by the figure it adds up to", () => {
  it.each(SHAPES)("pre-tax lines %j read Subtotal", (net, rate) => {
    const subtotal = round2(net.reduce((a, b) => a + b, 0));
    const grand = round2(subtotal * (1 + rate / 100));
    const items = net.map((amount) => ({ amount }));
    expect(lineSumBasis(items, subtotal, grand)).toBe("subtotal");
  });

  it.each(SHAPES)("tax-inclusive lines %j never read Subtotal", (net, rate) => {
    const subtotal = round2(net.reduce((a, b) => a + b, 0));
    const gross = net.map((n) => round2(n * (1 + rate / 100)));
    const grand = round2(gross.reduce((a, b) => a + b, 0));
    const items = gross.map((amount) => ({ amount }));
    const basis = lineSumBasis(items, subtotal, grand);
    expect(basis).toBe("grand_total");
    expect(LINE_SUM_LABEL[basis]).not.toBe("Subtotal");
  });

  it.each(SHAPES)("lines %j that match neither figure read Line total", (net, rate) => {
    const subtotal = round2(net.reduce((a, b) => a + b, 0));
    const grand = round2(subtotal * (1 + rate / 100));
    const items = [...net.map((amount) => ({ amount })), { amount: 1 }];
    expect(LINE_SUM_LABEL[lineSumBasis(items, subtotal, grand)]).toBe("Line total");
  });

  it("no tax: subtotal equals grand total, and the sum still reads Subtotal", () => {
    expect(lineSumBasis([{ amount: 40 }, { amount: 60 }], 100, 100)).toBe("subtotal");
  });

  it("missing figures and no lines are unmatched, never Subtotal", () => {
    expect(lineSumBasis([], 0, 0)).toBe("unmatched");
    expect(lineSumBasis(null, null, null)).toBe("unmatched");
    expect(lineSumBasis([{ amount: 50 }], null, null)).toBe("unmatched");
    expect(lineSumBasis([{ amount: 50 }], null, 50)).toBe("grand_total");
  });

  it("API strings and missing amounts are summed as money", () => {
    expect(sumLineAmounts([{ amount: "10.10" }, { amount: null }, { amount: 0.2 }])).toBe(10.3);
    expect(lineSumBasis([{ amount: "10.10" }, { amount: 0.2 }], "10.30", "12.15")).toBe("subtotal");
  });

  it("the outbound review console names its line sum the same way", () => {
    const source = readFileSync(
      path.join(process.cwd(), "app", "invoices", "outbound-review", "[id]", "page.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/\.reduce\([^)]*\)\s*=>[^,]*\.amount/);
    expect(source).not.toMatch(/Subtotal:\s*\{fmt/);
    expect(source).toContain("LINE_SUM_LABEL[lineSumBasis(invoice.items, invoice.subtotal, invoice.grand_total)]");
  });

  it("the review console never labels or saves a raw line sum as the subtotal", () => {
    const source = readFileSync(
      path.join(process.cwd(), "app", "invoices", "review", "[id]", "page.tsx"),
      "utf8",
    ).replace(/\/\/.*$/gm, "");
    // No hand-rolled sum of line amounts: every sum goes through sumLineAmounts.
    expect(source).not.toMatch(/\.reduce\([^)]*\)\s*=>[^,]*\.amount/);
    // The three places the sum is shown take their label from the basis.
    expect(source.match(/\{lineSumLabel\}/g)?.length).toBe(3);
    // The subtotal is written from the lines only inside the basis check.
    const save = source.slice(source.indexOf("const saveItems"), source.indexOf("setIsEditingItems(false)", source.indexOf("const saveItems")));
    expect(save.indexOf('=== "subtotal"')).toBeGreaterThan(-1);
    expect(save.indexOf("subtotal: newSubtotal")).toBeGreaterThan(save.indexOf('=== "subtotal"'));
    expect(save.split("} else {")[1]).not.toMatch(/subtotal/);
  });
});
