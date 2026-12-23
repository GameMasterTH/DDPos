"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownUp, CircleAlert, CircleCheck, ClipboardPenLine, History, LockKeyhole, Wallet } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import {
  dangerButton, inputStyle, labelStyle, pageStyle, panelStyle, primaryButton,
  rowAction, secondaryButton, titleStyle,
} from "@/components/ui/styles";
import {
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  formatThb,
  parseBahtToMinor,
} from "@/lib/currency";
import {
  closeShiftAction,
  openShiftAction,
  recordCashMovementAction,
  recordShiftReconciliationNoteAction,
} from "@/modules/shifts/actions";
import type { CashMovementDTO, ShiftSummaryDTO } from "@/modules/shifts/service";

interface ShiftsClientProps {
  activeShift: ShiftSummaryDTO | null;
  shifts: ShiftSummaryDTO[];
  totalCount: number;
  userRole: "MANAGER" | "CASHIER";
}

type ShiftAction = "open" | "movement" | "close" | "note";

type Feedback = {
  action: ShiftAction;
  type: "success" | "error";
  text: string;
};

const sectionStyle = `${panelStyle} space-y-4 p-4 sm:p-5`;
const amountInputStyle = `${inputStyle} min-h-11 text-right tabular-nums`;
const mobileLabel = "mb-0.5 block text-xs font-medium text-muted xl:hidden";

const historyColumns = [
  { label: "Cashier", numeric: false },
  { label: "Status", numeric: false },
  { label: "Opened", numeric: false },
  { label: "Closed", numeric: false },
  { label: "Opening", numeric: true },
  { label: "Expected", numeric: true },
  { label: "Counted", numeric: true },
  { label: "Difference", numeric: true },
];

function ShiftFeedback({ feedback }: { feedback: Feedback }) {
  const success = feedback.type === "success";
  const Icon = success ? CircleCheck : CircleAlert;
  return (
    <div
      role={success ? "status" : "alert"}
      className={`flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm ${
        success ? "bg-success-bg text-success" : "bg-danger-bg text-danger"
      }`}>
      <Icon size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
      <p>{feedback.text}</p>
    </div>
  );
}

function ShiftStatus({ status }: { status: ShiftSummaryDTO["status"] }) {
  return (
    <span className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
      status === "OPEN" ? "bg-success-bg text-success" : "bg-canvas text-muted"
    }`}>
      {status}
    </span>
  );
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(DEFAULT_LOCALE, {
    timeZone: DEFAULT_TIMEZONE,
  });
}

function formatDifferenceClass(diffMinor: number | null): string {
  if (diffMinor === null) return "text-muted";
  if (diffMinor === 0) return "text-success";
  if (diffMinor < 0) return "text-danger";
  return "text-warning";
}

export default function ShiftsClient({
  activeShift,
  shifts,
  totalCount,
  userRole,
}: ShiftsClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pendingAction, setPendingAction] = useState<ShiftAction | null>(null);

  // Open shift form
  const [openingCashInput, setOpeningCashInput] = useState("0.00");
  const openRequestIdRef = useRef<string | null>(null);

  // Cash movement form
  const [movementType, setMovementType] = useState<"CASH_IN" | "CASH_OUT">(
    "CASH_IN",
  );
  const [movementAmountInput, setMovementAmountInput] = useState("");
  const [movementReason, setMovementReason] = useState("");
  const movementRequestIdRef = useRef<string | null>(null);

  // Close shift form + confirmation modal
  const [countedCashInput, setCountedCashInput] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [isCloseConfirmOpen, setIsCloseConfirmOpen] = useState(false);
  const closeRequestIdRef = useRef<string | null>(null);

  // Manager reconciliation note modal
  const [noteTarget, setNoteTarget] = useState<ShiftSummaryDTO | null>(null);
  const [reconciliationNote, setReconciliationNote] = useState("");

  const parsedCountedMinor = countedCashInput.trim()
    ? parseBahtToMinor(countedCashInput)
    : null;
  const differencePreviewMinor =
    activeShift && parsedCountedMinor !== null
      ? parsedCountedMinor - activeShift.expectedCashMinor
      : null;

  const handleOpenShift = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    setFeedback(null);

    const openingCashMinor = parseBahtToMinor(openingCashInput);
    if (openingCashMinor === null) {
      setFeedback({
        action: "open",
        type: "error",
        text: "Please enter a valid starting cash amount in THB.",
      });
      return;
    }

    if (!openRequestIdRef.current) {
      openRequestIdRef.current = crypto.randomUUID();
    }
    const requestId = openRequestIdRef.current;

    setPendingAction("open");
    startTransition(async () => {
      try {
        const result = await openShiftAction({
          requestId,
          openingCashMinor,
        });

        if (!result.ok) {
          setFeedback({ action: "open", type: "error", text: result.message });
          return;
        }

        openRequestIdRef.current = null;
        setOpeningCashInput("0.00");
        setFeedback({
          action: "open", type: "success",
          text: `Shift opened with ${formatThb(result.data.openingCashMinor)}.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          action: "open", type: "error",
          text: "Network error while opening shift. Retry safely to avoid duplicate shifts.",
        });
      }
    });
  };

  const handleRecordMovement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift || isPending) return;
    setFeedback(null);

    const amountMinor = parseBahtToMinor(movementAmountInput);
    if (amountMinor === null || amountMinor <= 0) {
      setFeedback({
        action: "movement", type: "error",
        text: "Please enter a valid cash movement amount greater than ฿0.00.",
      });
      return;
    }

    const reason = movementReason.trim();
    if (!reason) {
      setFeedback({
        action: "movement", type: "error",
        text: "Please provide a reason for the cash movement.",
      });
      return;
    }

    if (!movementRequestIdRef.current) {
      movementRequestIdRef.current = crypto.randomUUID();
    }
    const requestId = movementRequestIdRef.current;

    setPendingAction("movement");
    startTransition(async () => {
      try {
        const result = await recordCashMovementAction({
          shiftId: activeShift.id,
          requestId,
          type: movementType,
          amountMinor,
          reason,
        });

        if (!result.ok) {
          setFeedback({ action: "movement", type: "error", text: result.message });
          return;
        }

        movementRequestIdRef.current = null;
        setMovementAmountInput("");
        setMovementReason("");
        setFeedback({
          action: "movement", type: "success",
          text: `Recorded ${movementType === "CASH_IN" ? "Cash In" : "Cash Out"} of ${formatThb(result.data.amountMinor)}.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          action: "movement", type: "error",
          text: "Failed to record cash movement. Please try again.",
        });
      }
    });
  };

  const handleRequestCloseConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift || isPending) return;
    setFeedback(null);

    if (parsedCountedMinor === null) {
      setFeedback({
        action: "close", type: "error",
        text: "Please enter a valid counted cash amount in THB.",
      });
      return;
    }

    setIsCloseConfirmOpen(true);
  };

  const handleConfirmClose = () => {
    if (!activeShift || isPending || parsedCountedMinor === null) return;
    setFeedback(null);

    if (!closeRequestIdRef.current) {
      closeRequestIdRef.current = crypto.randomUUID();
    }
    const closeRequestId = closeRequestIdRef.current;

    setPendingAction("close");
    startTransition(async () => {
      try {
        const result = await closeShiftAction({
          shiftId: activeShift.id,
          closeRequestId,
          countedCashMinor: parsedCountedMinor,
          closeNote: closeNote.trim() || undefined,
        });

        if (!result.ok) {
          setFeedback({ action: "close", type: "error", text: result.message });
          return;
        }

        closeRequestIdRef.current = null;
        setIsCloseConfirmOpen(false);
        setCountedCashInput("");
        setCloseNote("");
        setFeedback({
          action: "close", type: "success",
          text: `Shift closed. Counted ${formatThb(result.data.countedCashMinor ?? parsedCountedMinor)}, Expected ${formatThb(result.data.expectedCashMinor)}.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          action: "close", type: "error",
          text: "Network error while closing shift. Retry safely to avoid duplicate closes.",
        });
      }
    });
  };

  const handleSaveReconciliationNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTarget || isPending) return;
    setFeedback(null);

    const note = reconciliationNote.trim();
    if (!note) {
      setFeedback({
        action: "note", type: "error",
        text: "Please enter a reconciliation note.",
      });
      return;
    }

    setPendingAction("note");
    startTransition(async () => {
      try {
        const result = await recordShiftReconciliationNoteAction({
          shiftId: noteTarget.id,
          note,
        });

        if (!result.ok) {
          setFeedback({ action: "note", type: "error", text: result.message });
          return;
        }

        setNoteTarget(null);
        setReconciliationNote("");
        setFeedback({
          action: "note", type: "success",
          text: "Reconciliation note saved.",
        });
        router.refresh();
      } catch {
        setFeedback({
          action: "note", type: "error",
          text: "Failed to save reconciliation note. Please try again.",
        });
      }
    });
  };

  const recentMovements: CashMovementDTO[] = activeShift?.movements ?? [];

  const isManager = userRole === "MANAGER";
  const columns = isManager ? [...historyColumns, { label: "Actions", numeric: true }] : historyColumns;
  const cashMetrics = activeShift ? [
    { label: "Opening Cash", value: activeShift.openingCashMinor, color: "" },
    { label: `Cash Sales (${activeShift.cashSalesCount})`, value: activeShift.cashSalesMinor, color: "text-success" },
    { label: `Cash Refunds (${activeShift.confirmedCashRefundsCount})`, value: activeShift.confirmedCashRefundsMinor, color: "text-danger" },
    { label: "Cash In", value: activeShift.cashInMinor, color: "text-success" },
    { label: "Cash Out", value: activeShift.cashOutMinor, color: "text-danger" },
  ] : [];

  const dismissClose = () => {
    setIsCloseConfirmOpen(false);
    setFeedback(null);
  };

  const dismissNote = () => {
    setNoteTarget(null);
    setReconciliationNote("");
    setFeedback(null);
  };

  return (
    <div className={pageStyle}>
      <header>
        <h1 className={titleStyle}>Shifts</h1>
        <p className="mt-1 text-sm text-muted">
          Cashier shifts and cash drawer reconciliation <span className="whitespace-nowrap">· THB · {DEFAULT_TIMEZONE}</span>
        </p>
      </header>

      {feedback?.type === "success" && (feedback.action === "open" || feedback.action === "close") && (
        <ShiftFeedback feedback={feedback} />
      )}

      {activeShift === null ? (
        <section aria-labelledby="open-shift-title" className={`${sectionStyle} w-full max-w-xl`}>
          <div className="flex items-start gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-warm text-primary">
              <Wallet size={19} aria-hidden="true" />
            </div>
            <div>
              <h2 id="open-shift-title" className="text-base font-semibold">Open Shift</h2>
              <p className="mt-0.5 text-sm text-muted">Count the starting cash in the drawer before opening a shift.</p>
            </div>
          </div>
          <form onSubmit={handleOpenShift} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className={`${labelStyle} flex-1`}>
              Starting Cash (THB ฿)
              <input
                id="opening-cash"
                type="text"
                inputMode="decimal"
                placeholder="e.g. 1000.00"
                value={openingCashInput}
                disabled={isPending}
                onChange={(e) => {
                  openRequestIdRef.current = null;
                  setOpeningCashInput(e.target.value);
                }}
                className={amountInputStyle}
              />
            </label>
            <button type="submit" disabled={isPending} className={`${primaryButton} min-h-11`}>
              {isPending && pendingAction === "open" ? "Opening Shift..." : "Open Shift"}
            </button>
          </form>
          {feedback?.action === "open" && feedback.type === "error" && <ShiftFeedback feedback={feedback} />}
        </section>
      ) : (
        <>
          <section aria-labelledby="active-shift-title" className={sectionStyle}>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="active-shift-title" className="text-base font-semibold">Active Shift</h2>
                <ShiftStatus status={activeShift.status} />
              </div>
              <p className="mt-1 text-sm text-muted">
                <span className="font-medium wrap-anywhere text-ink">{activeShift.cashierNameSnapshot}</span>{" "}
                · Opened {formatDateTime(activeShift.openedAt)}
              </p>
            </div>
            <div className="grid gap-3 xl:grid-cols-[minmax(12rem,1fr)_minmax(0,3fr)]">
              <dl className="flex min-w-0 items-start gap-3 rounded-xl bg-surface-warm/75 p-4 text-primary">
                <Wallet size={20} aria-hidden="true" className="mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <dt className="text-xs font-semibold">Expected Cash</dt>
                  <dd className="mt-1 wrap-anywhere text-2xl font-bold tracking-tight text-ink tabular-nums">
                    {formatThb(activeShift.expectedCashMinor)}
                  </dd>
                </div>
              </dl>
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border-warm bg-border-warm/80 sm:grid-cols-5">
                {cashMetrics.map(({ label, value, color }) => (
                  <div key={label} className="min-w-0 bg-canvas px-3 py-3 last:max-sm:col-span-2">
                    <dt className="text-xs text-muted">{label}</dt>
                    <dd className={`mt-1 wrap-anywhere text-base font-semibold tabular-nums ${color}`}>
                      {formatThb(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
            <section aria-labelledby="cash-movements-title" className={sectionStyle}>
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-canvas text-primary">
                  <ArrowDownUp size={17} aria-hidden="true" />
                </div>
                <div>
                  <h2 id="cash-movements-title" className="text-base font-semibold">Cash In / Out</h2>
                  <p className="mt-0.5 text-sm text-muted">Record float additions, cash drops, or expenses.</p>
                </div>
              </div>

              <form onSubmit={handleRecordMovement} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className={labelStyle}>
                    Type
                    <select
                      id="movement-type"
                      value={movementType}
                      disabled={isPending}
                      onChange={(e) => {
                        movementRequestIdRef.current = null;
                        setMovementType(e.target.value === "CASH_OUT" ? "CASH_OUT" : "CASH_IN");
                      }}
                      className={`${inputStyle} min-h-11`}>
                      <option value="CASH_IN">Cash In (CASH_IN)</option>
                      <option value="CASH_OUT">Cash Out (CASH_OUT)</option>
                    </select>
                  </label>
                  <label className={labelStyle}>
                    Amount (THB ฿)
                    <input
                      id="movement-amount"
                      type="text"
                      inputMode="decimal"
                      placeholder="e.g. 200.00"
                      value={movementAmountInput}
                      disabled={isPending}
                      onChange={(e) => {
                        movementRequestIdRef.current = null;
                        setMovementAmountInput(e.target.value);
                      }}
                      className={amountInputStyle}
                    />
                  </label>
                </div>

                <label className={labelStyle}>
                  Reason
                  <input
                    id="movement-reason"
                    type="text"
                    placeholder="e.g. Change float top-up"
                    value={movementReason}
                    disabled={isPending}
                    onChange={(e) => {
                      movementRequestIdRef.current = null;
                      setMovementReason(e.target.value);
                    }}
                    className={`${inputStyle} min-h-11`}
                  />
                </label>

                {feedback?.action === "movement" && <ShiftFeedback feedback={feedback} />}
                <button type="submit" disabled={isPending} className={`${primaryButton} min-h-11 max-sm:w-full`}>
                  {isPending && pendingAction === "movement" ? "Recording..." : "Record Cash Movement"}
                </button>
              </form>

              <div className="border-t border-border-warm pt-4">
                <h3 className="text-sm font-semibold">Recent Movements</h3>
                {recentMovements.length === 0 ? (
                  <p className="mt-2 rounded-xl bg-canvas px-3 py-3 text-sm text-muted">
                    No cash movements recorded for this shift yet.
                  </p>
                ) : (
                  <ul className="mt-1 divide-y divide-border-warm text-sm">
                    {recentMovements.map((movement) => {
                      const isCashIn = movement.type === "CASH_IN";
                      return (
                        <li key={movement.id} className="flex items-start justify-between gap-3 py-3 last:pb-0">
                          <div className="min-w-0">
                            <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              isCashIn ? "bg-success-bg text-success" : "bg-danger-bg text-danger"
                            }`}>
                              {isCashIn ? "CASH IN" : "CASH OUT"}
                            </span>
                            <p className="mt-1 wrap-anywhere">{movement.reason}</p>
                            <p className="mt-0.5 text-xs text-muted">{formatDateTime(movement.createdAt)}</p>
                          </div>
                          <p className={`shrink-0 font-semibold tabular-nums ${isCashIn ? "text-success" : "text-danger"}`}>
                            {isCashIn ? "+" : "-"}{formatThb(movement.amountMinor)}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </section>

            <section aria-labelledby="close-shift-title" className={sectionStyle}>
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-canvas text-primary">
                  <LockKeyhole size={17} aria-hidden="true" />
                </div>
                <div>
                  <h2 id="close-shift-title" className="text-base font-semibold">Close Shift</h2>
                  <p className="mt-0.5 text-sm text-muted">
                    Count the cash in the drawer and compare it with the expected total.
                  </p>
                </div>
              </div>

              <form onSubmit={handleRequestCloseConfirm} className="space-y-3">
                <label className={labelStyle}>
                  Counted Cash (THB ฿)
                  <input
                    id="counted-cash"
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 1500.00"
                    value={countedCashInput}
                    disabled={isPending}
                    onChange={(e) => {
                      closeRequestIdRef.current = null;
                      setCountedCashInput(e.target.value);
                    }}
                    className={amountInputStyle}
                  />
                </label>
                <div
                  aria-live="polite"
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-border-warm bg-canvas px-3 py-2.5 text-sm">
                  <span className="font-medium">Difference (Counted − Expected)</span>
                  <span className={`font-semibold tabular-nums ${formatDifferenceClass(differencePreviewMinor)}`}>
                    {differencePreviewMinor === null
                      ? <><span aria-hidden>—</span><span className="sr-only">Enter the drawer amount to calculate the difference</span></>
                      : `${differencePreviewMinor > 0 ? "+" : ""}${formatThb(differencePreviewMinor)}`}
                  </span>
                </div>
                <label className={labelStyle}>
                  Close Note (optional)
                  <textarea
                    id="close-note"
                    rows={3}
                    placeholder="Explain any over/short variance or handover notes..."
                    value={closeNote}
                    disabled={isPending}
                    onChange={(e) => {
                      closeRequestIdRef.current = null;
                      setCloseNote(e.target.value);
                    }}
                    className={inputStyle}
                  />
                </label>
                {feedback?.action === "close" && feedback.type === "error" && !isCloseConfirmOpen && (
                  <ShiftFeedback feedback={feedback} />
                )}
                <button type="submit" disabled={isPending} className={`${dangerButton} min-h-11 max-sm:w-full`}>
                  Close Shift
                </button>
              </form>
            </section>
          </div>
        </>
      )}

      <section aria-labelledby="shift-history-title" className={`${panelStyle} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-warm px-4 py-4 sm:px-5">
          <h2 id="shift-history-title" className="text-base font-semibold">Shift History</h2>
          <p className="text-xs text-muted tabular-nums">Showing {shifts.length} of {totalCount}</p>
        </div>
        {feedback?.action === "note" && feedback.type === "success" && (
          <div className="px-4 py-3 sm:px-5">
            <ShiftFeedback feedback={feedback} />
          </div>
        )}
        {shifts.length === 0 ? (
          <div className="flex min-h-44 flex-col items-center justify-center gap-2 px-5 py-10 text-center">
            <div className="mb-1 grid size-11 place-items-center rounded-full bg-canvas text-muted">
              <History size={20} aria-hidden="true" />
            </div>
            <p role="status" className="text-sm font-semibold">No shifts recorded yet.</p>
          </div>
        ) : (
          <div
            role="region"
            aria-labelledby="shift-history-title"
            tabIndex={0}
            className="scrollbar-subtle focus-visible:-outline-offset-2 xl:overflow-x-auto">
            <table role="table" className="w-full border-collapse text-left text-sm max-xl:block xl:min-w-[870px]">
              <thead role="rowgroup" className="max-xl:sr-only">
                <tr role="row">
                  {columns.map(({ label, numeric }) => (
                    <th
                      key={label}
                      role="columnheader"
                      scope="col"
                      className={`border-b border-border-warm bg-canvas px-3 py-3 text-xs font-semibold whitespace-nowrap text-muted ${numeric ? "text-right" : ""}`}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup" className="max-xl:block">
                {shifts.map((shift) => (
                  <tr
                    key={shift.id}
                    role="row"
                    className="border-b border-border-warm/70 last:border-b-0 max-xl:grid max-xl:grid-cols-2 max-xl:gap-3 max-xl:p-4 xl:hover:bg-canvas/65 xl:[&>td]:px-3 xl:[&>td]:py-3">
                    <td role="cell" className="min-w-0 font-semibold wrap-anywhere">
                      <span aria-hidden="true" className={mobileLabel}>Cashier</span>
                      {shift.cashierNameSnapshot}
                    </td>
                    <td role="cell" className="max-xl:justify-self-end">
                      <span aria-hidden="true" className={mobileLabel}>Status</span>
                      <ShiftStatus status={shift.status} />
                    </td>
                    <td role="cell" className="text-muted xl:whitespace-nowrap">
                      <span aria-hidden="true" className={mobileLabel}>Opened</span>
                      {formatDateTime(shift.openedAt)}
                    </td>
                    <td role="cell" className="text-muted xl:whitespace-nowrap">
                      <span aria-hidden="true" className={mobileLabel}>Closed</span>
                      {formatDateTime(shift.closedAt)}
                    </td>
                    <td role="cell" className="min-w-0 tabular-nums max-xl:wrap-anywhere xl:text-right xl:whitespace-nowrap">
                      <span aria-hidden="true" className={mobileLabel}>Opening</span>
                      {formatThb(shift.openingCashMinor)}
                    </td>
                    <td role="cell" className="min-w-0 tabular-nums max-xl:wrap-anywhere xl:text-right xl:whitespace-nowrap">
                      <span aria-hidden="true" className={mobileLabel}>Expected</span>
                      {formatThb(shift.expectedCashMinor)}
                    </td>
                    <td role="cell" className="min-w-0 tabular-nums max-xl:wrap-anywhere xl:text-right xl:whitespace-nowrap">
                      <span aria-hidden="true" className={mobileLabel}>Counted</span>
                      {shift.countedCashMinor === null ? "—" : formatThb(shift.countedCashMinor)}
                    </td>
                    <td
                      role="cell"
                      className={`min-w-0 font-semibold tabular-nums max-xl:wrap-anywhere xl:text-right xl:whitespace-nowrap ${formatDifferenceClass(shift.differenceMinor)}`}>
                      <span aria-hidden="true" className={mobileLabel}>Difference</span>
                      {shift.differenceMinor === null
                        ? "—"
                        : `${shift.differenceMinor > 0 ? "+" : ""}${formatThb(shift.differenceMinor)}`}
                    </td>
                    {isManager && (
                      <td role="cell" className="max-xl:col-span-2 xl:text-right">
                        {shift.status === "CLOSED" ? (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => {
                              setFeedback(null);
                              setNoteTarget(shift);
                              setReconciliationNote("");
                            }}
                            className={`${rowAction} whitespace-nowrap text-primary hover:bg-canvas`}>
                            <ClipboardPenLine size={15} aria-hidden="true" />
                            Add Note
                          </button>
                        ) : (
                          <span className="text-muted max-xl:hidden">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {isCloseConfirmOpen && activeShift && parsedCountedMinor !== null && (
        <Dialog
          title="Confirm Shift Close"
          onClose={dismissClose}
          busy={isPending}
          footer={
            <>
              <button type="button" data-initial-focus disabled={isPending} onClick={dismissClose} className={secondaryButton}>
                Cancel
              </button>
              <button type="button" disabled={isPending} onClick={handleConfirmClose} className={dangerButton}>
                {isPending ? "Closing..." : "Confirm Close"}
              </button>
            </>
          }>
          <div className="space-y-4">
            <p className="text-sm text-muted">Review the counted cash before closing. Closing locks the shift totals.</p>
            <dl className="space-y-2 rounded-xl border border-border-warm bg-canvas p-4 text-sm">
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-muted">Expected Cash</dt>
                <dd className="font-semibold tabular-nums">{formatThb(activeShift.expectedCashMinor)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-muted">Counted Cash</dt>
                <dd className="font-semibold tabular-nums">{formatThb(parsedCountedMinor)}</dd>
              </div>
              {differencePreviewMinor !== null && (
                <div className="flex flex-wrap justify-between gap-x-3 border-t border-border-warm pt-2">
                  <dt className="font-semibold">Difference</dt>
                  <dd className={`font-bold tabular-nums ${formatDifferenceClass(differencePreviewMinor)}`}>
                    {differencePreviewMinor > 0 ? "+" : ""}{formatThb(differencePreviewMinor)}
                  </dd>
                </div>
              )}
            </dl>
            {feedback?.action === "close" && feedback.type === "error" && <ShiftFeedback feedback={feedback} />}
          </div>
        </Dialog>
      )}

      {noteTarget && (
        <Dialog
          title="Add Reconciliation Note"
          onClose={dismissNote}
          busy={isPending}
          footer={
            <>
              <button type="button" disabled={isPending} onClick={dismissNote} className={secondaryButton}>
                Cancel
              </button>
              <button type="submit" form="reconciliation-note-form" disabled={isPending} className={primaryButton}>
                {isPending ? "Saving..." : "Save Note"}
              </button>
            </>
          }>
          <form id="reconciliation-note-form" onSubmit={handleSaveReconciliationNote} className="space-y-4">
            <p className="text-sm text-muted">
              Append an audited note for{" "}
              <strong className="wrap-anywhere text-ink">{noteTarget.cashierNameSnapshot}</strong>&apos;s closed shift (
              {formatDateTime(noteTarget.openedAt)}). The shift totals stay locked.
            </p>
            <label className={labelStyle}>
              Note
              <textarea
                id="reconciliation-note-input"
                data-initial-focus
                rows={4}
                value={reconciliationNote}
                disabled={isPending}
                onChange={(e) => setReconciliationNote(e.target.value)}
                placeholder="Enter reconciliation review note..."
                className={inputStyle}
              />
            </label>
            {feedback?.action === "note" && feedback.type === "error" && <ShiftFeedback feedback={feedback} />}
          </form>
        </Dialog>
      )}
    </div>
  );
}
