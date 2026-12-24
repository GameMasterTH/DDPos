import { AppError } from "@/lib/server/errors";

export function allocateCost(value: bigint, used: bigint, available: bigint) {
  if (value < BigInt(0) || used <= BigInt(0) || used > available) {
    throw new AppError("VALIDATION_ERROR", "จำนวนหรือต้นทุนไม่ถูกต้อง");
  }
  const numerator = value * used;
  // Half up on the remaining balance. Exhaustion always takes the residual.
  return (numerator + available / BigInt(2)) / available;
}
