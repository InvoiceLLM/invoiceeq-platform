// =============================================================================
// FILE: tests/unit/review-number-fields.test.tsx
// FEATURE: Auditor Review Console — Extracted Fields. FE Gap 741.
//
// THE DEFECT CLASS: a formatted currency string handed to `<input type="number">`.
// A number input discards any value that is not a plain number, so the box
// renders empty while the stored value is correct. Total Amount, Tax Amount,
// Subtotal and Invoice Discount were blank on every invoice.
//
// TWO HALVES, the same shape `atlas-missed-surfaces.test.tsx` uses:
//   1. a real render proving the browser behaviour the fix relies on, across
//      unrelated amounts and currencies — a property, not one invoice's output;
//   2. a grep-shaped guard on the review console's source, because a render
//      test of a 1,100-line page with a PDF canvas in it is not what needs
//      guarding — what needs guarding is that no currency formatter feeds the
//      value of a field that is rendered as a number input.
// =============================================================================

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";

import { formatCurrency } from "@/lib/utils";

const AMOUNTS: Array<[number, string]> = [
  [78148, "INR"],
  [61469.2, "INR"],
  [0, "INR"],
  [1234.56, "USD"],
  [999999.99, "EUR"],
];

describe("FE Gap 741 — a number field holds the number only", () => {
  it.each(AMOUNTS)("a number input keeps the plain number %s (%s)", (amount) => {
    const { container } = render(<input type="number" value={String(amount)} readOnly />);
    const input = container.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe(String(amount));
    expect(Number(input.value)).toBe(amount);
  });

  it.each(AMOUNTS)("a number input discards the currency string for %s (%s)", (amount, currency) => {
    const { container } = render(
      <input type="number" value={formatCurrency(amount, currency)} readOnly />,
    );
    const input = container.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("");
  });

  it("the review console never formats the value of a number-typed field", () => {
    const source = readFileSync(
      path.join(process.cwd(), "app", "invoices", "review", "[id]", "page.tsx"),
      "utf8",
    );
    const start = source.indexOf("CORRECTABLE_FIELDS.map(");
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf("<EditableField", start);
    expect(end).toBeGreaterThan(start);
    // Everything that computes `displayed` for a field, comments removed.
    const block = source
      .slice(start, end)
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    expect(block).toContain("const displayed");
    expect(block).not.toMatch(/\bfmt\s*\(/);
    expect(block).not.toMatch(/\bformatCurrency\s*\(/);
    // The number-typed fields are still rendered as number inputs, not downgraded to text.
    const editable = source.slice(end, source.indexOf("/>", end));
    expect(editable).toMatch(/inputType=\{type === "percent" \? "text" : type\}/);
  });
});
