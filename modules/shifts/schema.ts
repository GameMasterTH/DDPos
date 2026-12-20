import { z } from "zod";
import { MAX_SAFE_MINOR_INT32 } from "@/lib/currency";

export const openShiftSchema = z.object({
  requestId: z
    .string()
    .trim()
    .min(8, "Request ID is too short.")
    .max(128, "Request ID is too long."),
  openingCashMinor: z
    .number()
    .int("Opening cash must be a whole number of satang.")
    .min(0, "Opening cash cannot be negative.")
    .max(MAX_SAFE_MINOR_INT32, "Opening cash exceeds the allowed maximum."),
});

export const recordCashMovementSchema = z.object({
  shiftId: z.string().trim().min(1, "Shift ID is required."),
  requestId: z
    .string()
    .trim()
    .min(8, "Request ID is too short.")
    .max(128, "Request ID is too long.")
    .optional(),
  type: z.enum(["CASH_IN", "CASH_OUT"]),
  amountMinor: z
    .number()
    .int("Amount must be a whole number of satang.")
    .positive("Amount must be greater than zero.")
    .max(MAX_SAFE_MINOR_INT32, "Amount exceeds the allowed maximum."),
  reason: z
    .string()
    .trim()
    .min(2, "Reason must be at least 2 characters.")
    .max(200, "Reason must be 200 characters or less."),
});

export const closeShiftSchema = z.object({
  shiftId: z.string().trim().min(1, "Shift ID is required."),
  closeRequestId: z
    .string()
    .trim()
    .min(8, "Close request ID is too short.")
    .max(128, "Close request ID is too long."),
  countedCashMinor: z
    .number()
    .int("Counted cash must be a whole number of satang.")
    .min(0, "Counted cash cannot be negative.")
    .max(MAX_SAFE_MINOR_INT32, "Counted cash exceeds the allowed maximum."),
  closeNote: z
    .string()
    .trim()
    .max(300, "Close note must be 300 characters or less.")
    .optional(),
});

export const reconciliationNoteSchema = z.object({
  shiftId: z.string().trim().min(1, "Shift ID is required."),
  note: z
    .string()
    .trim()
    .min(3, "Reconciliation note must be at least 3 characters.")
    .max(500, "Reconciliation note must be 500 characters or less."),
});

export type OpenShiftInput = z.infer<typeof openShiftSchema>;
export type RecordCashMovementInput = z.infer<typeof recordCashMovementSchema>;
export type CloseShiftInput = z.infer<typeof closeShiftSchema>;
export type ReconciliationNoteInput = z.infer<typeof reconciliationNoteSchema>;
