"use client";

import { useEffect, useState, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { CheckCircle, XCircle, Loader2, Pencil, Send, ShieldCheck, X, Undo2, AlertTriangle, Trash2, ChevronDown, FilePlus2 } from "lucide-react";
import Link from "next/link";
import { apiClient } from "@/lib/apiClient";
import { alertRef, correctionErrorMessage, resolveNotice, savedValues } from "@/lib/correctionResponse";
import { formatCurrency } from "@/lib/utils";
import { LINE_SUM_LABEL, lineSumBasis, sumLineAmounts } from "@/lib/lineItemsTotal";
import { PageHeaderActions, usePageHeader } from "@/components/layout/PageHeaderContext";
import { canCloneSource } from "@/types/invoice";
import PdfViewerCanvas from "@/components/audit/PdfViewerCanvas";
import OutboundAlertConsole, { StandingRuleResult } from "@/components/audit/OutboundAlertConsole";
import NotifyEmailPicker from "@/components/audit/NotifyEmailPicker";
import DetailListEditor from "@/components/audit/DetailListEditor";
import ChangeHistoryPanel from "@/components/audit/ChangeHistoryPanel";
import { useAuth } from "@/hooks/useAuth";
import { DetailEntry, OUTBOUND_DETAIL_LISTS } from "@/lib/correctableDetails";

interface OutboundInvoiceDetail {
  id: string;
  status: string;
  customer_name: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  grand_total: number | null;
  /** Returned by the API; read only to name the Line Items sum (FE Gap 743). */
  subtotal?: number | null;
  tax_amount: number | null;
  /**
   * FE Gap 183: ISO-4217 code. The backend has always returned it (this page
   * fetches the full ORM row via GET /invoices/{id}) -- the type simply never
   * declared it, so every amount on the outbound console rendered as "$".
   */
  currency?: string | null;
  sa_alerts: { id?: string; type: string; message: string; field?: string }[];
  items: { description: string; quantity?: number; unit_price?: number; amount: number }[] | null;
  // BE Gap 531: returned by GET /invoices/{id} all along; declared now that they can be corrected.
  vendor_name?: string | null;
  po_number?: string | null;
  notes?: string | null;
  discount_amount?: number | null;
  discount_percent?: number | null;
  taxes?: { tax_type: string; rate_percent?: number; amount: number }[];
  tax_ids?: { id_type: string; value: string; party?: string }[];
  payment_instructions?: { method_type: string; details: string }[];
  references?: { ref_type: string; value: string }[];
  addresses?: { address_type: string; text: string; country?: string }[];
  compliance_metadata?: { key: string; value: string }[];
}

const CORRECTABLE_FIELDS: { key: keyof OutboundInvoiceDetail; label: string; type: "text" | "date" | "number" | "percent" }[] = [
  { key: "customer_name", label: "Customer", type: "text" },
  { key: "invoice_number", label: "Invoice Number", type: "text" },
  { key: "invoice_date", label: "Date", type: "date" },
  { key: "due_date", label: "Due Date", type: "date" },
  { key: "grand_total", label: "Total Amount", type: "number" },
  { key: "tax_amount", label: "Tax Amount", type: "number" },
  // BE Gap 531: the rest of the header fields routers/outbound_audit.py now accepts.
  { key: "vendor_name", label: "Vendor (issuer)", type: "text" },
  { key: "po_number", label: "PO Number", type: "text" },
  { key: "currency", label: "Currency", type: "text" },
  { key: "discount_amount", label: "Invoice Discount", type: "number" },
  { key: "discount_percent", label: "Discount %", type: "percent" },
  { key: "notes", label: "Notes", type: "text" },
];

/**
 * FE Gap 183: was a standalone hardcoded-USD copy of the same broken pattern
 * `lib/utils.ts::formatCurrency` had. Now delegates to the shared, fixed
 * helper and takes the invoice's real currency. The "—" for a null amount is
 * kept -- this console distinguishes "not extracted" from "zero".
 */
function fmt(val?: number | null, currency?: string | null) {
  if (val == null) return "—";
  return formatCurrency(val, currency);
}

function EditableField({
  label,
  value,
  originalDisplay,
  onChange,
  onRevert,
  isDirty,
  isFlagged,
  disabled,
  focusNonce,
  inputType = "text",
}: {
  label: string;
  value: string;
  originalDisplay: string;
  onChange: (next: string) => void;
  onRevert: () => void;
  isDirty: boolean;
  isFlagged?: boolean;
  disabled?: boolean;
  focusNonce?: number;
  inputType?: "text" | "date" | "number";
}) {
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusNonce == null || disabled) return;
    setEditing(true);
    wrapRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusNonce, disabled]);

  const showCorrection = !disabled && (editing || isDirty);

  const baseClass = "w-full rounded-lg border px-3 py-2 text-sm outline-none transition-colors";
  const stateClass = disabled
    ? "border-[#222D3D] bg-[#1E293B] text-slate-300 select-none cursor-not-allowed"
    : editing
    ? "border-blue-500 bg-[#1E293B] text-slate-100 cursor-text"
    : isDirty
    ? "border-blue-500/60 bg-blue-950/20 text-blue-100 cursor-pointer hover:border-blue-400"
    : isFlagged
    ? "border-yellow-600/60 bg-[#1E293B] text-slate-300 cursor-pointer hover:border-yellow-400"
    : "border-[#222D3D] bg-[#1E293B] text-slate-300 cursor-pointer hover:border-slate-500";

  return (
    <div ref={wrapRef} className="flex flex-col gap-1" data-testid={`field-${label}`}>
      <label className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
        {label}
        {isDirty && (
          <span title="Corrected — will be saved on resolve/dismiss">
            <Pencil size={10} className="text-blue-400" />
          </span>
        )}
        {isFlagged && !isDirty && (
          <span title="An open alert refers to this field">
            <AlertTriangle size={10} className="text-yellow-400" />
          </span>
        )}
      </label>
      <input
        ref={inputRef}
        type={inputType}
        className={`${baseClass} ${stateClass}`}
        value={value}
        readOnly={disabled || !editing}
        onClick={() => !disabled && setEditing(true)}
        onFocus={() => !disabled && setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) => onChange(e.target.value)}
        tabIndex={disabled ? -1 : 0}
      />
      {showCorrection && (
        <div
          data-testid="inline-correction"
          className="flex items-center gap-1.5 rounded-md border border-[#222D3D] bg-[#0B1220] px-2 py-1 text-[11px]"
        >
          <span className="shrink-0 text-slate-500">Extracted</span>
          <span className="min-w-0 flex-1 truncate text-slate-500 line-through" title={originalDisplay}>
            {originalDisplay || "empty"}
          </span>
          {isDirty && (
            <button
              type="button"
              onClick={onRevert}
              onMouseDown={(e) => e.preventDefault()}
              className="flex shrink-0 items-center gap-1 rounded border border-slate-600/50 px-1.5 py-0.5 text-slate-400 transition hover:border-slate-400 hover:text-slate-200"
              title={`Discard the correction to ${label}`}
            >
              <Undo2 size={10} /> Revert
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function OutboundAuditorReviewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  // Change history is Admin-only (routers/audit_history.py refuses anyone else).
  const { role } = useAuth();
  const isAdmin = role === "Admin";

  const [invoice, setInvoice] = useState<OutboundInvoiceDetail | null>(null);
  const [initialInvoice, setInitialInvoice] = useState<OutboundInvoiceDetail | null>(null);
  const [alerts, setAlerts] = useState<{ id?: string; type: string; message: string; field?: string }[]>([]);
  const [corrections, setCorrections] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<"send" | "paid" | "delete" | null>(null);
  const [savingCorrection, setSavingCorrection] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // BE Gaps 535/538: a saved resolve that raised an alert or skipped an already-cleared dismissal.
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  // Bumped after every successful save or lifecycle action so an open Change history panel reloads.
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [applyAsStandingRule, setApplyAsStandingRule] = useState(false);
  const [standingRuleResult, setStandingRuleResult] = useState<StandingRuleResult | null>(null);
  const [notifyEmails, setNotifyEmails] = useState<string[]>([]);
  const [isAlertsExpanded, setIsAlertsExpanded] = useState(false);

  const [focusRequest, setFocusRequest] = useState<{ field: string; nonce: number } | null>(null);

  usePageHeader({
    title: "Outbound Auditor Console",
    agentIcon: "🛡️",
    agentName: "SENTINEL",
    agentRole: "Audit & Compliance",
    subtitle: invoice ? `Invoice #${invoice.invoice_number ?? invoice.id}` : undefined,
    backHref: "/invoices",
  });

  useEffect(() => {
    if (!id) return;
    apiClient
      .get<OutboundInvoiceDetail>(`/invoices/${id}`)
      .then((res) => {
        let items: { description: string; quantity?: number; unit_price?: number; amount: number }[] = [];
        if (Array.isArray(res.data.items)) {
          items = res.data.items;
        } else if (typeof res.data.items === "string") {
          try {
            const parsed = JSON.parse(res.data.items);
            if (Array.isArray(parsed)) items = parsed;
          } catch {}
        }
        setInvoice({ ...res.data, items });
        setInitialInvoice({ ...res.data, items });
        setAlerts(res.data.sa_alerts ?? []);
      })
      .catch(() => setError("Invoice not found or access denied."))
      .finally(() => setLoading(false));
  }, [id]);

  const displayValue = (key: keyof OutboundInvoiceDetail): string => {
    if (key in corrections) return corrections[key as string];
    const raw = invoice?.[key];
    if (raw == null) return "";
    return String(raw);
  };

  const originalDisplay = (key: keyof OutboundInvoiceDetail): string => {
    const raw = initialInvoice?.[key];
    if (raw == null) return "";
    if (CORRECTABLE_FIELDS.find((f) => f.key === key)?.type === "number") {
      return fmt(Number(raw), invoice?.currency);
    }
    if (CORRECTABLE_FIELDS.find((f) => f.key === key)?.type === "percent") {
      return `${raw}%`;
    }
    return String(raw);
  };

  const handleFieldChange = (key: string, next: unknown) => {
    setCorrections((prev) => ({ ...prev, [key]: next }));
  };

  // BE Gap 531: a list detail's current rows — the staged correction if there is one, else what was extracted.
  const detailRows = (field: string): DetailEntry[] => {
    const value = field in corrections ? corrections[field] : (invoice as unknown as Record<string, unknown> | null)?.[field];
    return Array.isArray(value) ? (value as DetailEntry[]) : [];
  };

  const handleRevertField = (key: string) => {
    setCorrections((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSaveCorrection = async () => {
    if (!invoice) return;
    setSavingCorrection(true);
    try {
      const res = await apiClient.put(`/outbound-audit/resolve/${invoice.id}`, {
        dismissed_alerts: alerts.map(alertRef),
        corrections: Object.keys(corrections).length > 0 ? corrections : undefined,
        apply_as_standing_rule: applyAsStandingRule || undefined,
      });
      // FE Gap 499: show what the server saved, not what was typed.
      setInvoice((prev) => (prev ? { ...prev, ...savedValues<OutboundInvoiceDetail>(res.data?.corrections_applied) } : prev));
      setSaveError(null);
      // BE Gaps 535/538: keep the server's open alerts (a correction can raise one) and say what was skipped.
      setSaveNotice(resolveNotice(res.data));
      setHistoryRefreshKey((key) => key + 1);
      setAlerts(res.data?.remaining_alerts ?? []);
      setCorrections({});
      setApplyAsStandingRule(false);
      if (res.data?.standing_rule_result) setStandingRuleResult(res.data.standing_rule_result);
    } catch (err) {
      console.error("Save correction failed:", err);
      setSaveError(correctionErrorMessage(err));
    } finally {
      setSavingCorrection(false);
    }
  };

  const handleConfirmSend = async () => {
    if (!invoice) return;
    setActionLoading("send");
    try {
      await apiClient.put(`/outbound-invoices/${invoice.id}/confirm-send`, {
        ...(notifyEmails.length > 0 ? { notify_emails: notifyEmails } : {}),
      });
      setInvoice((prev) => (prev ? { ...prev, status: "SENT" } : prev));
      setHistoryRefreshKey((key) => key + 1);
    } catch (err) {
      console.error("Confirm-send failed:", err);
    } finally {
      setActionLoading(null);
    }
  };

  const handleMarkPaid = async () => {
    if (!invoice) return;
    setActionLoading("paid");
    try {
      await apiClient.put(`/outbound-invoices/${invoice.id}/mark-paid`, {
        ...(notifyEmails.length > 0 ? { notify_emails: notifyEmails } : {}),
      });
      setInvoice((prev) => (prev ? { ...prev, status: "PAID" } : prev));
      setHistoryRefreshKey((key) => key + 1);
    } catch (err) {
      console.error("Mark-paid failed:", err);
    } finally {
      setActionLoading(null);
    }
  };

  /**
   * Gap 282: the outbound review screen had no delete action. Same soft-delete
   * call the Outbound Invoices table and the inbound table both make —
   * `DELETE /invoices/{id}` is direction-agnostic (outbound invoices are rows
   * in the same `Invoice` table, flagged `flow_direction == "OUTBOUND"`), so no
   * outbound-specific endpoint was needed. Navigates back to the Audit Queue
   * afterwards because this route can no longer resolve the invoice it exists
   * to show.
   */
  const handleDelete = async () => {
    if (!invoice) return;
    const label = invoice.invoice_number ?? invoice.id;
    if (
      !window.confirm(
        `Delete outbound invoice ${label}? It will be removed from your outbound ledger, dashboards and reports. The record and its audit history are retained.`
      )
    ) {
      return;
    }
    setActionLoading("delete");
    try {
      await apiClient.delete(`/invoices/${invoice.id}`);
      router.push("/invoices");
    } catch (err) {
      console.error("Delete failed:", err);
      window.alert("Failed to delete invoice. Please try again.");
      setActionLoading(null);
    }
  };

  if (loading) {
    return (
      <div className="flex h-96 items-center justify-center text-slate-400">
        <Loader2 size={28} className="animate-spin" />
      </div>
    );
  }

  if (error || !invoice) {
    return (
      <div className="flex h-96 flex-col items-center justify-center gap-3 text-slate-400">
        <XCircle size={32} className="text-red-400" />
        <p>{error ?? "Something went wrong."}</p>
      </div>
    );
  }

  const isVerifiedOrNeedsReview = invoice.status === "VERIFIED" || invoice.status === "NEEDS_REVIEW";
  const isSent = invoice.status === "SENT";
  const hasUnsavedCorrections = Object.keys(corrections).length > 0;
  const isResolved = invoice.status === "SENT" || invoice.status === "PAID";
  // Feature 20 / BE Feature 17 decision D4: this invoice can seed a clone only
  // once its own values are trusted. The builder page would still refuse a bad
  // source (the BE 409s on build-defaults) -- this only hides an action that
  // would bounce.
  const canClone = canCloneSource(invoice.status);

  const flaggedFields = new Set(
    alerts
      .map((a) => a.field)
      .filter((f): f is string => typeof f === "string" && f !== "")
  );

  const resolveCorrection = (alert: { field?: string }) => {
    if (!alert.field) return null;
    const fieldObj = CORRECTABLE_FIELDS.find((f) => f.key === alert.field);
    if (!fieldObj) return null;
    if (!(alert.field in corrections)) return null;

    return {
      field: alert.field,
      label: fieldObj.label,
      oldValue: originalDisplay(alert.field as keyof OutboundInvoiceDetail),
      newValue: corrections[alert.field],
    };
  };

  return (
    <div className="flex h-full flex-col gap-4 p-6 overflow-y-auto custom-scrollbar">
      <PageHeaderActions>
        <span
          className={`rounded-full border px-2 sm:px-2.5 py-0.5 sm:py-1 text-[10px] sm:text-xs font-medium whitespace-nowrap shrink-0 ${
            invoice.status === "PAID"
              ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-300"
              : invoice.status === "SENT"
              ? "border-sky-600/50 bg-sky-500/10 text-sky-300"
              : invoice.status === "NEEDS_REVIEW"
              ? "border-yellow-600/50 bg-yellow-500/10 text-yellow-300"
              : "border-slate-600/50 bg-slate-700/30 text-slate-300"
          }`}
        >
          {invoice.status.replace("_", " ")}
        </span>

        {isVerifiedOrNeedsReview && (
          <button
            onClick={handleConfirmSend}
            disabled={!!actionLoading}
            className="flex items-center gap-1 sm:gap-1.5 whitespace-nowrap rounded-lg border border-emerald-500/50 bg-emerald-600/20 px-2 sm:px-2.5 xl:px-3 py-1 sm:py-1.5 text-[10px] sm:text-xs font-semibold text-emerald-300 transition hover:bg-emerald-600/40 disabled:opacity-50 shrink-0"
          >
            {actionLoading === "send" ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
            <span>Approve<span className="hidden 2xl:inline"> &amp; Send</span></span>
          </button>
        )}

        {isSent && (
          <button
            onClick={handleMarkPaid}
            disabled={!!actionLoading}
            className="flex items-center gap-1 sm:gap-1.5 whitespace-nowrap rounded-lg border border-emerald-500/50 bg-emerald-600/20 px-2 sm:px-2.5 xl:px-3 py-1 sm:py-1.5 text-[10px] sm:text-xs font-semibold text-emerald-300 transition hover:bg-emerald-600/40 disabled:opacity-50 shrink-0"
          >
            {actionLoading === "paid" ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle size={13} />}
            <span><span className="hidden 2xl:inline">Mark </span>Paid</span>
          </button>
        )}

        {/* Feature 20: the builder is reachable from an existing invoice only
            (founder decision, 2026-09-04) -- this header action and the
            equivalent row action on OutboundInvoicesTable are the only two
            ways in. There is no source picker on the Sending tab. */}
        {canClone && (
          <Link
            href={`/invoices/outbound-builder?source=${invoice.id}`}
            data-testid="clone-invoice"
            title="Create a new invoice starting from this one"
            className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-blue-500/50 bg-blue-600/20 px-2 sm:px-3 py-1 sm:py-1.5 text-[10px] sm:text-xs font-semibold text-blue-300 transition hover:bg-blue-600/40"
          >
            <FilePlus2 size={13} />
            New invoice from this
          </Link>
        )}

        {/* Gap 282: delete, offered at every lifecycle stage the same way the
            Outbound Invoices table offers it on every row — a misfiled upload
            is just as likely to be noticed after it is SENT/PAID as before. */}
        <button
          onClick={handleDelete}
          disabled={!!actionLoading}
          title="Delete invoice"
          className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-500/50 bg-rose-600/10 px-2 sm:px-3 py-1 sm:py-1.5 text-[10px] sm:text-xs font-semibold text-rose-300 transition hover:bg-rose-600/30 disabled:opacity-50"
        >
          {actionLoading === "delete" ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
          Delete
        </button>
      </PageHeaderActions>

      {(isVerifiedOrNeedsReview || isSent) && (
        <NotifyEmailPicker emailSet="outbound" selected={notifyEmails} onChange={setNotifyEmails} />
      )}



      {/* 3-COLUMN SPLIT LAYOUT: PDF (40%) | Extracted Fields (30%) | Line Items (30%) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)_minmax(0,1fr)] flex-1">
        {/* COLUMN 1 (40% width) — PDF Viewer */}
        <PdfViewerCanvas
          invoiceId={invoice.id}
          title={`Invoice ${invoice.invoice_number ?? invoice.id}`}
          status={invoice.status}
        />

        {/* COLUMN 2 (30% width) — Extracted Fields */}
        <section
          data-testid="fields-panel"
          className="flex flex-col rounded-xl border border-[#222D3D] bg-[#0F172A] overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 bg-[#0B1220] px-4 py-2.5 border-b border-[#222D3D]">
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">
              Extracted Fields
            </p>
            <span className="shrink-0 rounded-md border border-[#222D3D] px-2 py-0.5 text-[11px] text-slate-500">
              {isResolved ? "Resolved — read-only" : "Click to edit"}
            </span>
          </div>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto custom-scrollbar p-4">
            <div className="flex flex-col gap-3">
              {CORRECTABLE_FIELDS.map(({ key, label, type }) => {
                const rawValue = displayValue(key);
                const displayed =
                  key in corrections
                    ? rawValue
                    : type === "number"
                    ? fmt(rawValue ? Number(rawValue) : null, invoice.currency)
                    : type === "percent" && rawValue
                    ? `${rawValue}%`
                    : rawValue;
                return (
                  <EditableField
                    key={key as string}
                    label={label}
                    value={displayed}
                    originalDisplay={originalDisplay(key)}
                    onChange={(next) => handleFieldChange(key as string, next)}
                    onRevert={() => handleRevertField(key as string)}
                    isDirty={key in corrections}
                    isFlagged={flaggedFields.has(key as string)}
                    disabled={isResolved}
                    focusNonce={focusRequest?.field === (key as string) ? focusRequest.nonce : undefined}
                    inputType={type === "number" ? "text" : type === "date" ? "text" : "text"}
                  />
                );
              })}
            </div>

            {/* BE Gap 531: the list-shaped details of this invoice, each correctable. Shown on an
                unsent invoice even when nothing was extracted, so a missing entry can be added. */}
            {(!isResolved || OUTBOUND_DETAIL_LISTS.some((spec) => detailRows(spec.field).length > 0)) && (
              <div
                data-testid="outbound-details-panel"
                className="flex flex-col gap-2 rounded-xl border border-[#222D3D] bg-[#0B1220] p-3"
              >
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Additional Details</p>
                {OUTBOUND_DETAIL_LISTS.map((spec) => (
                  <DetailListEditor
                    key={spec.field}
                    spec={spec}
                    rows={detailRows(spec.field)}
                    isDirty={spec.field in corrections}
                    disabled={isResolved}
                    formatNumber={(value, format) => (format === "money" ? fmt(value, invoice.currency) : `${value}%`)}
                    onChange={(rows) => handleFieldChange(spec.field, rows)}
                    onRevert={() => handleRevertField(spec.field)}
                  />
                ))}
              </div>
            )}

            {/* Admin-only: who changed this invoice, when, and what (routers/audit_history.py). */}
            {isAdmin && <ChangeHistoryPanel invoiceId={invoice.id} refreshKey={historyRefreshKey} />}
          </div>

          {saveNotice && (
            <div role="status" className="shrink-0 border-t border-[#222D3D] p-3 bg-[#0F172A]">
              <div className="flex items-start gap-2 rounded-lg border border-amber-600/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                <span className="flex-1">{saveNotice}</span>
                <button
                  type="button"
                  onClick={() => setSaveNotice(null)}
                  aria-label="Dismiss message"
                  className="shrink-0 text-amber-300 hover:text-amber-100"
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {saveError && !isResolved && (
            <div role="alert" className="shrink-0 border-t border-[#222D3D] p-3 bg-[#0F172A]">
              <div className="flex items-start gap-2 rounded-lg border border-red-600/40 bg-red-950/20 px-3 py-2 text-xs text-red-200">
                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                <span className="flex-1">{saveError}</span>
                <button
                  type="button"
                  onClick={() => setSaveError(null)}
                  aria-label="Dismiss message"
                  className="shrink-0 text-red-300 hover:text-red-100"
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {/* Pinned Action Footer */}
          {hasUnsavedCorrections && !isResolved && (
            <div className="shrink-0 border-t border-[#222D3D] p-3 bg-[#0F172A]">
              <div className="flex flex-col gap-2 rounded-lg border border-blue-600/40 bg-blue-950/20 px-3 py-2 text-xs text-blue-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <Pencil size={12} />
                    {Object.keys(corrections).length} field(s) corrected
                  </span>
                  <button
                    onClick={handleSaveCorrection}
                    disabled={!!actionLoading || savingCorrection}
                    className="shrink-0 rounded-md border border-blue-500/50 bg-blue-600/20 px-2.5 py-1 text-xs font-semibold text-blue-200 transition hover:bg-blue-600/40 disabled:opacity-50"
                  >
                    {savingCorrection ? "Saving..." : "Save Correction"}
                  </button>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-blue-300/90">
                  <input
                    type="checkbox"
                    checked={applyAsStandingRule}
                    onChange={(e) => setApplyAsStandingRule(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-blue-500/50 bg-transparent accent-blue-500"
                  />
                  Apply this correction as a standing rule for all future outbound invoices?
                </label>
              </div>
            </div>
          )}
        </section>

        {/* COLUMN 3 (30% width) — Discrepancy Warnings & Line Items Table */}
        <section data-testid="column-3-panel" className="flex flex-col gap-4">
          {/* Discrepancy Warnings Card */}
          <div
            data-testid="alerts-banner"
            className="flex flex-col rounded-xl border border-yellow-700/50 bg-[#0F172A] overflow-hidden shrink-0"
          >
            <button
              type="button"
              onClick={() => setIsAlertsExpanded((prev) => !prev)}
              className="flex items-center justify-between gap-3 px-4 py-2.5 bg-yellow-950/20 hover:bg-yellow-950/30 transition-colors text-left"
            >
              <div className="flex items-center gap-3">
                <span className="rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-0.5 font-mono text-xs font-semibold tracking-wider text-[#10B981]">
                  SENTINEL
                </span>
                {alerts.length > 0 ? (
                  <span className="shrink-0 rounded-md border border-yellow-700/50 bg-yellow-950/40 px-2 py-0.5 text-[11px] font-medium text-yellow-300">
                    {alerts.length} open alert{alerts.length === 1 ? "" : "s"}
                  </span>
                ) : (
                  <span className="shrink-0 rounded-md border border-emerald-700/50 bg-emerald-950/40 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                    No alerts
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors">
                <span>{isAlertsExpanded || alerts.length > 0 ? "Collapse" : "Expand alerts"}</span>
                <ChevronDown
                  size={14}
                  className={`transition-transform duration-200 ${isAlertsExpanded || alerts.length > 0 ? "rotate-180" : ""}`}
                />
              </div>
            </button>

            {(isAlertsExpanded || alerts.length > 0) && (
              <div className="border-t border-[#222D3D] p-4 max-h-[300px] overflow-y-auto custom-scrollbar">
                <OutboundAlertConsole
                  invoiceId={invoice.id}
                  alerts={alerts}
                  currentStatus={invoice.status}
                  onAlertsChange={setAlerts}
                  corrections={corrections}
                  applyAsStandingRule={applyAsStandingRule}
                  resolveCorrection={resolveCorrection}
                  onFocusField={(field) => setFocusRequest((prev) => ({ field, nonce: (prev?.nonce ?? 0) + 1 }))}
                  onError={setSaveError}
                  onDismissed={(res) => {
                    setSaveError(null);
                    setSaveNotice(resolveNotice(res));
                    setHistoryRefreshKey((key) => key + 1);
                    if (Object.keys(corrections).length > 0) {
                      // FE Gap 499: show what the server saved, not what was typed.
                      setInvoice((prev) => (prev ? { ...prev, ...savedValues<OutboundInvoiceDetail>(res?.corrections_applied) } : prev));
                      setCorrections({});
                    }
                    setApplyAsStandingRule(false);
                    if (res?.standing_rule_result) setStandingRuleResult(res.standing_rule_result);
                  }}
                />

                {standingRuleResult && (
                  <div
                    className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                      standingRuleResult.applied
                        ? "border-emerald-600/40 bg-emerald-950/20 text-emerald-200"
                        : "border-amber-600/40 bg-amber-950/20 text-amber-200"
                    }`}
                  >
                    <ShieldCheck size={14} className="mt-0.5 shrink-0" />
                    <div className="flex-1">
                      {standingRuleResult.applied ? (
                        <>
                          <p className="font-medium">Standing rule applied.</p>
                          {standingRuleResult.rules_added?.map((r, i) => (
                            <p key={i} className="text-emerald-300/80 mt-0.5">{r}</p>
                          ))}
                        </>
                      ) : (
                        <p>{standingRuleResult.reason || "Rule not applied."}</p>
                      )}
                    </div>
                    <button onClick={() => setStandingRuleResult(null)} className="shrink-0 text-current opacity-60 hover:opacity-100">
                      <X size={12} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Line Items Card */}
          <div
            data-testid="line-items-panel"
            className="flex flex-col rounded-xl border border-[#222D3D] bg-[#0F172A] overflow-hidden flex-1"
          >
          <div className="flex items-center justify-between gap-2 bg-[#0B1220] px-4 py-2.5 border-b border-[#222D3D] shrink-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">
                Line Items
              </p>
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300 border border-slate-700">
                {(invoice.items ?? []).length} items
              </span>
              <span className="rounded bg-blue-950/40 px-2 py-0.5 font-mono text-[11px] text-blue-300 border border-blue-800/40">
                {/* FE Gap 743: "Subtotal" only when the lines add up to the stored subtotal. */}
                {LINE_SUM_LABEL[lineSumBasis(invoice.items, invoice.subtotal, invoice.grand_total)]}: {fmt(sumLineAmounts(invoice.items), invoice.currency)}
              </span>
            </div>
          </div>

          <div className="flex-1 overflow-auto custom-scrollbar p-3">
            {invoice.items && invoice.items.length > 0 ? (
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#222D3D] text-[10px] uppercase tracking-wide text-slate-500">
                    <th className="pb-2 pr-3 font-medium">#</th>
                    <th className="pb-2 pr-3 font-medium">Description</th>
                    <th className="pb-2 pr-3 text-right font-medium">Qty</th>
                    <th className="pb-2 pr-3 text-right font-medium">Unit Price</th>
                    <th className="pb-2 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222D3D]/60 text-slate-300 text-xs">
                  {invoice.items.map((item, idx) => (
                    <tr key={idx}>
                      <td className="py-2 pr-3 text-slate-500">{idx + 1}</td>
                      <td className="py-2 pr-3">{item.description}</td>
                      <td className="py-2 pr-3 text-right text-slate-400">{item.quantity ?? "—"}</td>
                      <td className="py-2 pr-3 text-right text-slate-400">{item.unit_price != null ? fmt(item.unit_price, invoice.currency) : "—"}</td>
                      <td className="py-2 text-right font-medium text-slate-200">{fmt(item.amount, invoice.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-xs text-slate-500 italic py-4">No line items extracted.</p>
            )}
          </div>
        </div>
      </section>
    </div>
  </div>
);
}
