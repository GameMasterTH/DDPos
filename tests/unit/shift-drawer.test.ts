import { expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { computeShiftDrawerTotals } from "@/modules/shifts/service";

it("reads each drawer result before issuing another query on a single transaction client", async () => {
  let busy = false;
  const read = async <T>(value: T) => {
    if (busy) throw new Error("Overlapping transaction queries");
    busy = true;
    await Promise.resolve();
    busy = false;
    return value;
  };
  const tx = {
    sale: {
      aggregate: ({ where }: { where: { shiftId?: string } }) => read({
        _sum: { totalMinor: where.shiftId ? 1200 : 300 },
        _count: { id: where.shiftId ? 3 : 1 },
      }),
    },
    cashMovement: { findMany: () => read([]) },
  } as unknown as Prisma.TransactionClient;

  await expect(computeShiftDrawerTotals(tx, "test-shift", 500)).resolves.toMatchObject({
    cashSalesMinor: 1200, cashSalesCount: 3, confirmedCashRefundsMinor: 300,
    confirmedCashRefundsCount: 1, expectedCashMinor: 1400,
  });
});
