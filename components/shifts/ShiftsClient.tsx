"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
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

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(DEFAULT_LOCALE, {
    timeZone: DEFAULT_TIMEZONE,
  });
}

function formatDifferenceClass(diffMinor: number | null): string {
  if (diffMinor === null) return "text-gray-500";
  if (diffMinor === 0) return "text-green-700";
  if (diffMinor < 0) return "text-red-600";
  return "text-amber-700";
}

export default function ShiftsClient({
  activeShift,
  shifts,
  totalCount,
  userRole,
}: ShiftsClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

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
        type: "error",
        text: "Please enter a valid starting cash amount in THB.",
      });
      return;
    }

    if (!openRequestIdRef.current) {
      openRequestIdRef.current = crypto.randomUUID();
    }
    const requestId = openRequestIdRef.current;

    startTransition(async () => {
      try {
        const result = await openShiftAction({
          requestId,
          openingCashMinor,
        });

        if (!result.ok) {
          setFeedback({ type: "error", text: result.message });
          return;
        }

        openRequestIdRef.current = null;
        setOpeningCashInput("0.00");
        setFeedback({
          type: "success",
          text: `Shift opened with ${formatThb(result.data.openingCashMinor)}.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          type: "error",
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
        type: "error",
        text: "Please enter a valid cash movement amount greater than ฿0.00.",
      });
      return;
    }

    const reason = movementReason.trim();
    if (!reason) {
      setFeedback({
        type: "error",
        text: "Please provide a reason for the cash movement.",
      });
      return;
    }

    if (!movementRequestIdRef.current) {
      movementRequestIdRef.current = crypto.randomUUID();
    }
    const requestId = movementRequestIdRef.current;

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
          setFeedback({ type: "error", text: result.message });
          return;
        }

        movementRequestIdRef.current = null;
        setMovementAmountInput("");
        setMovementReason("");
        setFeedback({
          type: "success",
          text: `Recorded ${movementType === "CASH_IN" ? "Cash In" : "Cash Out"} of ${formatThb(result.data.amountMinor)}.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          type: "error",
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
        type: "error",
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

    startTransition(async () => {
      try {
        const result = await closeShiftAction({
          shiftId: activeShift.id,
          closeRequestId,
          countedCashMinor: parsedCountedMinor,
          closeNote: closeNote.trim() || undefined,
        });

        if (!result.ok) {
          setFeedback({ type: "error", text: result.message });
          return;
        }

        closeRequestIdRef.current = null;
        setIsCloseConfirmOpen(false);
        setCountedCashInput("");
        setCloseNote("");
        setFeedback({
          type: "success",
          text: `Shift closed. Counted ${formatThb(result.data.countedCashMinor ?? parsedCountedMinor)}, Expected ${formatThb(result.data.expectedCashMinor)}.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          type: "error",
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
        type: "error",
        text: "Please enter a reconciliation note.",
      });
      return;
    }

    startTransition(async () => {
      try {
        const result = await recordShiftReconciliationNoteAction({
          shiftId: noteTarget.id,
          note,
        });

        if (!result.ok) {
          setFeedback({ type: "error", text: result.message });
          return;
        }

        setNoteTarget(null);
        setReconciliationNote("");
        setFeedback({
          type: "success",
          text: "Reconciliation note saved.",
        });
        router.refresh();
      } catch {
        setFeedback({
          type: "error",
          text: "Failed to save reconciliation note. Please try again.",
        });
      }
    });
  };

  const recentMovements: CashMovementDTO[] = activeShift?.movements ?? [];

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6">
      <div>
        <h1 className="text-4xl sm:text-5xl font-bold">Shifts</h1>
        <p className="text-gray-500 mt-2">
          Cashier shift &amp; cash drawer management (THB · {DEFAULT_TIMEZONE})
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.type === "success"
              ? "border-green-200 bg-green-50 text-green-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}>
          {feedback.text}
        </div>
      )}

      {/* Open Shift Card */}
      {activeShift === null ? (
        <section className="bg-white rounded-xl shadow p-6 max-w-xl">
          <h2 className="text-xl font-semibold text-gray-900">Open Shift</h2>
          <p className="text-sm text-gray-500 mt-1">
            Count your starting cash float in the drawer before opening a new
            shift.
          </p>

          <form onSubmit={handleOpenShift} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="opening-cash"
                className="block text-sm font-medium text-gray-700 mb-1">
                Starting Cash (THB ฿)
              </label>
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
                className="w-full border rounded-lg px-3 py-2.5 min-h-[44px] text-right font-semibold"
              />
            </div>

            <button
              type="submit"
              disabled={isPending}
              className="w-full sm:w-auto px-6 py-2.5 min-h-[44px] rounded-lg bg-[#793E25] text-white font-medium hover:bg-[#65321E] disabled:bg-[#793E25]/45 transition cursor-pointer disabled:cursor-not-allowed">
              {isPending ? "Opening Shift..." : "Open Shift"}
            </button>
          </form>
        </section>
      ) : (
        <div className="space-y-6">
          {/* Active Shift Summary */}
          <section className="bg-white rounded-xl shadow p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2 className="text-xl font-semibold text-gray-900">
                  Active Shift
                </h2>
                <span className="inline-flex items-center rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800">
                  OPEN
                </span>
              </div>
              <p className="text-sm text-gray-500">
                Opened {formatDateTime(activeShift.openedAt)} ·{" "}
                <span className="font-medium text-gray-700">
                  {activeShift.cashierNameSnapshot}
                </span>
              </p>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
              <div className="rounded-lg border p-3 bg-gray-50">
                <p className="text-xs text-gray-500">Opening Cash</p>
                <p className="mt-1 text-lg font-semibold text-gray-900">
                  {formatThb(activeShift.openingCashMinor)}
                </p>
              </div>
              <div className="rounded-lg border p-3 bg-gray-50">
                <p className="text-xs text-gray-500">
                  Cash Sales ({activeShift.cashSalesCount})
                </p>
                <p className="mt-1 text-lg font-semibold text-green-700">
                  {formatThb(activeShift.cashSalesMinor)}
                </p>
              </div>
              <div className="rounded-lg border p-3 bg-gray-50">
                <p className="text-xs text-gray-500">
                  Cash Refunds ({activeShift.confirmedCashRefundsCount})
                </p>
                <p className="mt-1 text-lg font-semibold text-red-600">
                  {formatThb(activeShift.confirmedCashRefundsMinor)}
                </p>
              </div>
              <div className="rounded-lg border p-3 bg-gray-50">
                <p className="text-xs text-gray-500">Cash In</p>
                <p className="mt-1 text-lg font-semibold text-green-700">
                  {formatThb(activeShift.cashInMinor)}
                </p>
              </div>
              <div className="rounded-lg border p-3 bg-gray-50">
                <p className="text-xs text-gray-500">Cash Out</p>
                <p className="mt-1 text-lg font-semibold text-red-600">
                  {formatThb(activeShift.cashOutMinor)}
                </p>
              </div>
              <div className="rounded-lg border border-[#E5DFD9] p-3 bg-[#F0E0D4]/60">
                <p className="text-xs font-medium text-[#793E25]">
                  Expected Cash
                </p>
                <p className="mt-1 text-lg font-bold text-[#30241F]">
                  {formatThb(activeShift.expectedCashMinor)}
                </p>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Cash In / Out */}
            <section className="bg-white rounded-xl shadow p-6 space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">
                  Cash In / Out
                </h2>
                <p className="text-sm text-gray-500 mt-0.5">
                  Record paid-in float additions or cash drops / expenses.
                </p>
              </div>

              <form onSubmit={handleRecordMovement} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="movement-type"
                      className="block text-sm font-medium text-gray-700 mb-1">
                      Type
                    </label>
                    <select
                      id="movement-type"
                      value={movementType}
                      disabled={isPending}
                      onChange={(e) => {
                        movementRequestIdRef.current = null;
                        setMovementType(
                          e.target.value === "CASH_OUT"
                            ? "CASH_OUT"
                            : "CASH_IN",
                        );
                      }}
                      className="w-full border rounded-lg px-3 py-2.5 min-h-[44px] bg-white">
                      <option value="CASH_IN">Cash In (CASH_IN)</option>
                      <option value="CASH_OUT">Cash Out (CASH_OUT)</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="movement-amount"
                      className="block text-sm font-medium text-gray-700 mb-1">
                      Amount (THB ฿)
                    </label>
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
                      className="w-full border rounded-lg px-3 py-2.5 min-h-[44px] text-right font-semibold"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="movement-reason"
                    className="block text-sm font-medium text-gray-700 mb-1">
                    Reason
                  </label>
                  <input
                    id="movement-reason"
                    type="text"
                    placeholder="e.g. Change float top-up or petty cash expense"
                    value={movementReason}
                    disabled={isPending}
                    onChange={(e) => {
                      movementRequestIdRef.current = null;
                      setMovementReason(e.target.value);
                    }}
                    className="w-full border rounded-lg px-3 py-2.5 min-h-[44px]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isPending}
                  className="px-5 py-2.5 min-h-[44px] rounded-lg bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 disabled:bg-gray-400 transition cursor-pointer disabled:cursor-not-allowed">
                  {isPending ? "Recording..." : "Record Cash Movement"}
                </button>
              </form>

              <div className="border-t pt-4">
                <h3 className="text-sm font-semibold text-gray-700 mb-2">
                  Recent Movements
                </h3>
                {recentMovements.length === 0 ? (
                  <p className="text-sm text-gray-500">
                    No cash movements recorded for this shift yet.
                  </p>
                ) : (
                  <ul className="divide-y text-sm">
                    {recentMovements.map((m) => (
                      <li
                        key={m.id}
                        className="py-2 flex items-center justify-between gap-3">
                        <div>
                          <span
                            className={`inline-block rounded px-2 py-0.5 text-xs font-medium mr-2 ${
                              m.type === "CASH_IN"
                                ? "bg-green-100 text-green-800"
                                : "bg-red-100 text-red-800"
                            }`}>
                            {m.type === "CASH_IN" ? "CASH IN" : "CASH OUT"}
                          </span>
                          <span className="text-gray-800">{m.reason}</span>
                          <p className="text-xs text-gray-400 mt-0.5">
                            {formatDateTime(m.createdAt)}
                          </p>
                        </div>
                        <span
                          className={`font-semibold shrink-0 ${
                            m.type === "CASH_IN"
                              ? "text-green-700"
                              : "text-red-600"
                          }`}>
                          {m.type === "CASH_IN" ? "+" : "-"}
                          {formatThb(m.amountMinor)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* Close Shift */}
            <section className="bg-white rounded-xl shadow p-6 space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">
                  Close Shift
                </h2>
                <p className="text-sm text-gray-500 mt-0.5">
                  Count the physical cash in the drawer and compare against
                  expected cash ({formatThb(activeShift.expectedCashMinor)}).
                </p>
              </div>

              <form onSubmit={handleRequestCloseConfirm} className="space-y-4">
                <div>
                  <label
                    htmlFor="counted-cash"
                    className="block text-sm font-medium text-gray-700 mb-1">
                    Counted Cash (THB ฿)
                  </label>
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
                    className="w-full border rounded-lg px-3 py-2.5 min-h-[44px] text-right font-semibold"
                  />
                </div>

                {differencePreviewMinor !== null && (
                  <div className="flex items-center justify-between rounded-lg border bg-gray-50 px-4 py-3 text-sm">
                    <span className="font-medium text-gray-700">
                      Difference (Counted − Expected)
                    </span>
                    <span
                      className={`font-bold ${formatDifferenceClass(differencePreviewMinor)}`}>
                      {differencePreviewMinor > 0 ? "+" : ""}
                      {formatThb(differencePreviewMinor)}
                    </span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="close-note"
                    className="block text-sm font-medium text-gray-700 mb-1">
                    Close Note (optional)
                  </label>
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
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isPending}
                  className="px-5 py-2.5 min-h-[44px] rounded-lg bg-red-600 text-white text-sm font-medium hover:bg-red-700 disabled:bg-red-300 transition cursor-pointer disabled:cursor-not-allowed">
                  Close Shift
                </button>
              </form>
            </section>
          </div>
        </div>
      )}

      {/* Shift History Table */}
      <section className="bg-white rounded-xl shadow overflow-hidden">
        <div className="p-6 border-b flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold text-gray-900">Shift History</h2>
          <p className="text-sm text-gray-500">
            Showing {shifts.length} of {totalCount}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 border-b text-gray-600 uppercase text-xs">
              <tr>
                <th className="px-4 py-3">Cashier</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Opened</th>
                <th className="px-4 py-3">Closed</th>
                <th className="px-4 py-3 text-right">Opening</th>
                <th className="px-4 py-3 text-right">Expected</th>
                <th className="px-4 py-3 text-right">Counted</th>
                <th className="px-4 py-3 text-right">Difference</th>
                {userRole === "MANAGER" && (
                  <th className="px-4 py-3 text-right">Actions</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {shifts.length === 0 ? (
                <tr>
                  <td
                    colSpan={userRole === "MANAGER" ? 9 : 8}
                    className="px-4 py-8 text-center text-gray-500">
                    No shifts recorded yet.
                  </td>
                </tr>
              ) : (
                shifts.map((shift) => (
                  <tr key={shift.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-medium text-gray-900">
                      {shift.cashierNameSnapshot}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          shift.status === "OPEN"
                            ? "bg-green-100 text-green-800"
                            : "bg-gray-100 text-gray-700"
                        }`}>
                        {shift.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap">
                      {formatDateTime(shift.openedAt)}
                    </td>
                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap">
                      {formatDateTime(shift.closedAt)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {formatThb(shift.openingCashMinor)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {formatThb(shift.expectedCashMinor)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {shift.countedCashMinor !== null
                        ? formatThb(shift.countedCashMinor)
                        : "—"}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-semibold whitespace-nowrap ${formatDifferenceClass(
                        shift.differenceMinor,
                      )}`}>
                      {shift.differenceMinor !== null
                        ? `${shift.differenceMinor > 0 ? "+" : ""}${formatThb(shift.differenceMinor)}`
                        : "—"}
                    </td>
                    {userRole === "MANAGER" && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {shift.status === "CLOSED" ? (
                          <button
                            type="button"
                            onClick={() => {
                              setNoteTarget(shift);
                              setReconciliationNote("");
                            }}
                            className="text-[#793E25] hover:text-[#65321E] font-medium text-xs cursor-pointer">
                            Add Note
                          </button>
                        ) : (
                          <span className="text-gray-400 text-xs">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Close Shift Confirmation Dialog */}
      {isCloseConfirmOpen && activeShift && parsedCountedMinor !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="close-shift-dialog-title"
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4">
            <h3
              id="close-shift-dialog-title"
              className="text-lg font-semibold text-gray-900">
              Confirm Shift Close
            </h3>
            <p className="text-sm text-gray-600">
              Once closed, shift totals cannot be edited. Please review the
              counted cash below:
            </p>
            <div className="rounded-lg border bg-gray-50 p-4 text-sm space-y-2">
              <div className="flex justify-between">
                <span className="text-gray-600">Expected Cash</span>
                <span className="font-semibold">
                  {formatThb(activeShift.expectedCashMinor)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Counted Cash</span>
                <span className="font-semibold">
                  {formatThb(parsedCountedMinor)}
                </span>
              </div>
              <div className="border-t pt-2 flex justify-between">
                <span className="font-medium text-gray-700">Difference</span>
                <span
                  className={`font-bold ${formatDifferenceClass(
                    differencePreviewMinor,
                  )}`}>
                  {differencePreviewMinor !== null && differencePreviewMinor > 0
                    ? "+"
                    : ""}
                  {differencePreviewMinor !== null
                    ? formatThb(differencePreviewMinor)
                    : "—"}
                </span>
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setIsCloseConfirmOpen(false)}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-40">
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={handleConfirmClose}
                className="px-4 py-2 min-h-[40px] rounded-lg bg-red-600 text-sm font-medium text-white hover:bg-red-700 cursor-pointer disabled:bg-red-300">
                {isPending ? "Closing..." : "Confirm Close"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manager Reconciliation Note Dialog */}
      {noteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="reconciliation-note-dialog-title"
            onSubmit={handleSaveReconciliationNote}
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4">
            <h3
              id="reconciliation-note-dialog-title"
              className="text-lg font-semibold text-gray-900">
              Add Reconciliation Note
            </h3>
            <p className="text-sm text-gray-600">
              Append an audited note for{" "}
              <strong>{noteTarget.cashierNameSnapshot}</strong>&apos;s closed shift (
              {formatDateTime(noteTarget.openedAt)}). Closed amounts remain
              immutable.
            </p>
            <div>
              <label
                htmlFor="reconciliation-note-input"
                className="block text-sm font-medium text-gray-700 mb-1">
                Note
              </label>
              <textarea
                id="reconciliation-note-input"
                rows={4}
                value={reconciliationNote}
                disabled={isPending}
                onChange={(e) => setReconciliationNote(e.target.value)}
                placeholder="Enter reconciliation review note..."
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => {
                  setNoteTarget(null);
                  setReconciliationNote("");
                }}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-40">
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#793E25] text-sm font-medium text-white hover:bg-[#65321E] cursor-pointer disabled:bg-[#793E25]/45">
                {isPending ? "Saving..." : "Save Note"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
