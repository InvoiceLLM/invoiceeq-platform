// =============================================================================
// FILE: lib/lineItemsTotal.ts
// FEATURE: Auditor Review Console — Line Items panel. FE Gap 743.
//
// A line item stores one `amount` and no per-line tax, so the sum of the lines
// is whatever the invoice's Amount column printed: pre-tax on some invoices,
// tax-inclusive on others. The panel used to call that sum "Subtotal" on every
// invoice and to write it into the invoice's subtotal when lines were edited.
//
// The sum is named by the stored figure it adds up to, checked by arithmetic,
// never assumed. The comparison is at currency precision (two decimals, the
// same half-up rounding the rest of the app's money maths uses) — it is an
// equality check, not a tolerance.
// =============================================================================

import { roundHalfUp } from "@/lib/invoiceBuilderMath";

export type LineSumBasis = "subtotal" | "grand_total" | "unmatched";

type Amount = number | string | null | undefined;

const toMoney = (value: Amount): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? roundHalfUp(n) : null;
};

/** Sum of the lines' `amount`, at currency precision. A missing amount counts as 0. */
export function sumLineAmounts(items: ReadonlyArray<{ amount?: Amount }> | null | undefined): number {
  return roundHalfUp((items ?? []).reduce((acc, item) => acc + (Number(item?.amount) || 0), 0));
}

/**
 * Which stored figure the lines add up to. Subtotal is checked first, so an
 * invoice with no tax (subtotal == grand total) keeps reading "Subtotal".
 * No lines, or lines that match neither figure, are "unmatched".
 */
export function lineSumBasis(
  items: ReadonlyArray<{ amount?: Amount }> | null | undefined,
  subtotal: Amount,
  grandTotal: Amount,
): LineSumBasis {
  if (!items || items.length === 0) return "unmatched";
  const sum = sumLineAmounts(items);
  if (toMoney(subtotal) === sum) return "subtotal";
  if (toMoney(grandTotal) === sum) return "grand_total";
  return "unmatched";
}

/** What the Line Items panel calls the sum of the lines. */
export const LINE_SUM_LABEL: Record<LineSumBasis, string> = {
  subtotal: "Subtotal",
  grand_total: "Total (incl. tax)",
  unmatched: "Line total",
};
