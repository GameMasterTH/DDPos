import type { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/server/errors";
import { activationId } from "@/modules/costing/valuation";

type Tx = Prisma.TransactionClient;
type ActivityRow = {
  day: string; shiftId: string | null; sold: bigint; refunds: bigint;
  known: bigint; unknown: bigint; cost: string;
};

function safe(n: bigint) {
  const amount = Number(n);
  if (!Number.isSafeInteger(amount)) throw new AppError("VALIDATION_ERROR", "ยอดรวมสูงเกินไป กรุณาลดช่วงวันที่");
  return amount;
}

function margin(profit: bigint, revenue: bigint) {
  if (!revenue) return null;
  const absolute = (n: bigint) => n < BigInt(0) ? -n : n;
  const denominator = absolute(revenue);
  const hundredths = (absolute(profit) * BigInt(10000) + denominator / BigInt(2)) / denominator;
  const sign = hundredths && (profit < BigInt(0)) !== (revenue < BigInt(0)) ? "-" : "";
  return sign + (hundredths / BigInt(100)).toString() + "." + (hundredths % BigInt(100)).toString().padStart(2, "0");
}

// Called inside the same repeatable-read transaction as the legacy status breakdowns.
export async function readActivity(tx: Tx, start: Date, end: Date) {
  const activation = await tx.valuationActivation.findUnique({ where: { id: activationId } });
  const events = await tx.$queryRaw<ActivityRow[]>`
    WITH events AS (
      SELECT id, "createdAt" AS at, "shiftId", "totalMinor", 1 AS direction
      FROM "Sale" WHERE "createdAt" >= ${start} AND "createdAt" < ${end}
      UNION ALL
      SELECT id, coalesce("refundConfirmedAt","voidedAt"), CASE WHEN "refundConfirmedAt" IS NOT NULL THEN "voidedInShiftId" END, "totalMinor", -1
      FROM "Sale" WHERE status='VOIDED'
        AND coalesce("refundConfirmedAt","voidedAt") >= ${start}
        AND coalesce("refundConfirmedAt","voidedAt") < ${end}
    ), costs AS (
      SELECT i."saleId", count(i."cogsMinor") FILTER (WHERE a.id IS NOT NULL) AS known,
        count(*) - count(i."cogsMinor") FILTER (WHERE a.id IS NOT NULL) AS unknown,
        sum(i."cogsMinor") FILTER (WHERE a.id IS NOT NULL) AS cost
      FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId"
      LEFT JOIN "ValuationActivation" a ON a.id=${activationId}
        AND (s."createdAt" AT TIME ZONE 'UTC') >= a."effectiveAt"
      WHERE i."saleId" IN (SELECT id FROM events)
      GROUP BY i."saleId"
    )
    SELECT to_char((e.at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok','YYYY-MM-DD') AS day,
      e."shiftId",
      coalesce(sum(e."totalMinor") FILTER (WHERE direction=1),0)::bigint AS sold,
      coalesce(sum(e."totalMinor") FILTER (WHERE direction=-1),0)::bigint AS refunds,
      sum(coalesce(c.known,0))::bigint AS known, sum(coalesce(c.unknown,1))::bigint AS unknown,
      coalesce(sum(c.cost * e.direction),0)::text AS cost
    FROM events e LEFT JOIN costs c ON c."saleId"=e.id
    GROUP BY 1,2 ORDER BY 1,2
  `;
  type Totals = { sales: bigint; refunds: bigint };
  const days = new Map<string, Totals>();
  const shifts = new Map<string | null, Totals>();
  let sales = BigInt(0), refunds = BigInt(0), known = BigInt(0), unknown = BigInt(0), cost = BigInt(0);
  for (const row of events) {
    const add = (t?: Totals) => ({
      sales: (t?.sales ?? BigInt(0)) + row.sold, refunds: (t?.refunds ?? BigInt(0)) + row.refunds,
    });
    days.set(row.day, add(days.get(row.day)));
    shifts.set(row.shiftId, add(shifts.get(row.shiftId)));
    sales += row.sold;
    refunds += row.refunds;
    known += row.known;
    unknown += row.unknown;
    cost += BigInt(row.cost);
  }
  const drawerNames = new Map((await tx.shift.findMany({
    where: { id: { in: [...shifts.keys()].filter((id): id is string => id !== null) } },
    select: { id: true, cashierNameSnapshot: true },
  })).map(row => [row.id, row.cashierNameSnapshot]));
  const net = sales - refunds;
  const covered = !!activation && activation.effectiveAt < end && known > BigInt(0) && !unknown;
  const profit = net - cost;
  const pickupAt = { gte: start, lt: end };
  const pending = await tx.order.count({ where: { status: "PENDING", pickupAt } });
  const unallocated = await tx.order.count({ where: {
    status: "CONFIRMED", pickupAt, reservations: { none: { status: "ACTIVE" } },
  } });
  const allocated = await tx.order.count({ where: {
    status: "CONFIRMED", pickupAt, reservations: { some: { status: "ACTIVE" } },
  } });
  const ready = await tx.order.count({ where: { status: "READY", pickupAt } });
  const planned = await tx.productionBatch.aggregate({
    where: { createdAt: pickupAt }, _sum: { plannedYield: true },
  });
  const completed = await tx.productionBatch.aggregate({
    where: { completedAt: pickupAt }, _sum: { actualYield: true, waste: true },
  });
  const losses = await tx.$queryRaw<{ loss: string }[]>`
    SELECT coalesce(sum("totalCostMinor"),0)::text AS loss FROM "ProductionBatch"
    WHERE "actualYield"=0 AND "completedAt" >= ${start} AND "completedAt" < ${end}
  `;
  const stock = await tx.$queryRaw<{sku:string;name:string;onHand:number;reserved:number;available:number}[]>`
    SELECT p.sku, p.name, p."stockQty" AS "onHand", coalesce(sum(r.qty),0)::int AS reserved,
      (p."stockQty"-coalesce(sum(r.qty),0))::int AS available
    FROM "Product" p LEFT JOIN "StockReservation" r ON r."productId"=p.id AND r.status='ACTIVE'
    WHERE NOT p."isBundle" GROUP BY p.id ORDER BY p.sku
  `;
  return {
    soldMinor: safe(sales), refundMinor: safe(refunds), netMinor: safe(net),
    byDay: [...days].map(([date, t]) => ({ date, soldMinor: safe(t.sales), refundMinor: safe(t.refunds) })),
    drawers: [...shifts].map(([shiftId, t]) => ({
      shiftId, cashierName: shiftId ? drawerNames.get(shiftId) ?? null : null, salesMinor: safe(t.sales), refundMinor: safe(t.refunds), netMinor: safe(t.sales - t.refunds),
    })),
    cost: {
      knownLines: safe(known), unknownLines: safe(unknown), knownCostMinor: cost.toString(),
      profitMinor: covered ? profit.toString() : null, marginPercent: covered ? margin(profit, net) : null,
      effectiveAt: activation?.effectiveAt.toISOString() ?? null, basis: activation?.basis ?? null,
    },
    demand: {
      pending, unallocated, allocated, ready, plannedUnits: planned._sum.plannedYield ?? 0,
      producedUnits: completed._sum.actualYield ?? 0, wasteUnits: completed._sum.waste ?? 0,
      lossMinor: losses[0].loss,
    }, stock,
  };
}
export type Activity = Awaited<ReturnType<typeof readActivity>>;
