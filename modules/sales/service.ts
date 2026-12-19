import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient, SaleStatus } from "@/generated/prisma/client";
import {
  DEFAULT_CURRENCY,
  DEFAULT_TIMEZONE,
  MAX_SAFE_MINOR_INT32,
} from "@/lib/currency";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import {
  checkoutSchema,
  type CheckoutInput,
  type CheckoutItemInput,
} from "./schema";

export interface StoreSnapshotDTO {
  storeName: string;
  address: string;
  contact: string;
  receiptFooter: string;
}

export interface ReceiptItemDTO {
  id: string;
  productId: string;
  skuSnapshot: string;
  nameSnapshot: string;
  unitNameSnapshot?: string;
  unitPriceMinor: number;
  qty: number;
  lineTotalMinor: number;
}

export interface ReceiptDTO {
  saleId: string;
  invoiceNo: string;
  createdAt: string;
  status: SaleStatus;
  currency: string;
  cashierName: string;
  storeSnapshot: StoreSnapshotDTO;
  items: ReceiptItemDTO[];
  totalItems: number;
  subtotalMinor: number;
  totalMinor: number;
  payment: {
    method: "CASH";
    amountMinor: number;
    receivedMinor: number;
    changeMinor: number;
  };
  voidedAt: string | null;
  voidReason: string | null;
}

const MAX_TX_RETRIES = 3;

export function normalizeAndMergeItems(
  items: CheckoutItemInput[],
): CheckoutItemInput[] {
  const byProduct = new Map<string, CheckoutItemInput>();

  for (const item of items) {
    const existing = byProduct.get(item.productId);
    if (existing) {
      if (existing.expectedPriceMinor !== item.expectedPriceMinor) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Conflicting expected prices for the same product in cart.",
        );
      }
      const mergedQty = existing.qty + item.qty;
      if (!Number.isSafeInteger(mergedQty) || mergedQty > 10_000) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Combined quantity exceeds supported limit.",
        );
      }
      existing.qty = mergedQty;
    } else {
      byProduct.set(item.productId, { ...item });
    }
  }

  // Deterministic ordering by productId minimizes deadlock probability on concurrent updates
  return [...byProduct.values()].sort((a, b) =>
    a.productId.localeCompare(b.productId),
  );
}

export function computeCheckoutFingerprint(
  mergedItems: CheckoutItemInput[],
  cashReceivedMinor: number,
): string {
  const canonical = JSON.stringify({
    items: mergedItems.map((i) => [i.productId, i.qty, i.expectedPriceMinor]),
    cashReceivedMinor,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function generateInvoiceNo(now = new Date()): string {
  const datePart = new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(now)
    .replaceAll("-", "");
  return `INV-${datePart}-${randomUUID().toUpperCase()}`;
}

function parseStoreSnapshot(raw: unknown): StoreSnapshotDTO {
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    return {
      storeName:
        typeof obj.storeName === "string" && obj.storeName
          ? obj.storeName
          : "Marvelle Cake",
      address: typeof obj.address === "string" ? obj.address : "",
      contact: typeof obj.contact === "string" ? obj.contact : "",
      receiptFooter:
        typeof obj.receiptFooter === "string" ? obj.receiptFooter : "",
    };
  }
  return {
    storeName: "Marvelle Cake",
    address: "",
    contact: "",
    receiptFooter: "",
  };
}

function isRetryableTxError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string }).code;
  if (code === "P2034" || code === "40001" || code === "40P01") {
    return true;
  }
  const message =
    err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    message.includes("deadlock detected") ||
    message.includes("could not serialize access")
  );
}

function isRequestIdUniqueConflict(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string }).code;
  if (code !== "P2002") return false;
  const meta = (err as { meta?: { target?: unknown } }).meta;
  const target = Array.isArray(meta?.target)
    ? meta.target.join(",")
    : String(meta?.target ?? "");
  return target.includes("requestId") || String(err).includes("requestId");
}

async function loadReceiptByRequestId(
  prisma: PrismaClient,
  requestId: string,
): Promise<{
  cashierId: string;
  requestFingerprint: string;
  receipt: ReceiptDTO;
} | null> {
  const sale = await prisma.sale.findUnique({
    where: { requestId },
    include: {
      items: { orderBy: { id: "asc" } },
      payment: true,
    },
  });

  if (!sale || !sale.payment) {
    return null;
  }

  return {
    cashierId: sale.cashierId,
    requestFingerprint: sale.requestFingerprint,
    receipt: mapSaleToReceiptDTO(sale, sale.items, sale.payment),
  };
}

export function mapSaleToReceiptDTO(
  sale: {
    id: string;
    invoiceNo: string;
    createdAt: Date;
    status: SaleStatus;
    currency: string;
    cashierNameSnapshot: string;
    storeSnapshot: unknown;
    totalMinor: number;
    voidedAt: Date | null;
    voidReason: string | null;
  },
  items: ReceiptItemDTO[],
  payment: {
    method: "CASH";
    amountMinor: number;
    receivedMinor: number;
    changeMinor: number;
  },
): ReceiptDTO {
  const totalItems = items.reduce((sum, item) => sum + item.qty, 0);

  return {
    saleId: sale.id,
    invoiceNo: sale.invoiceNo,
    createdAt: sale.createdAt.toISOString(),
    status: sale.status,
    currency: sale.currency,
    cashierName: sale.cashierNameSnapshot,
    storeSnapshot: parseStoreSnapshot(sale.storeSnapshot),
    items: items.map((item) => ({
      id: item.id,
      productId: item.productId,
      skuSnapshot: item.skuSnapshot,
      nameSnapshot: item.nameSnapshot,
      unitNameSnapshot: item.unitNameSnapshot,
      unitPriceMinor: item.unitPriceMinor,
      qty: item.qty,
      lineTotalMinor: item.lineTotalMinor,
    })),
    totalItems,
    subtotalMinor: sale.totalMinor,
    totalMinor: sale.totalMinor,
    payment: {
      method: payment.method,
      amountMinor: payment.amountMinor,
      receivedMinor: payment.receivedMinor,
      changeMinor: payment.changeMinor,
    },
    voidedAt: sale.voidedAt ? sale.voidedAt.toISOString() : null,
    voidReason: sale.voidReason,
  };
}

export async function checkoutSale(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: CheckoutInput,
): Promise<ReceiptDTO> {
  assertPermission(actor, "pos:sell");

  const parsed = checkoutSchema.safeParse(rawInput);
  if (!parsed.success) {
    const raw = parsed.error.flatten().fieldErrors;
    const fieldErrors: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.length > 0) fieldErrors[k] = v;
    }
    throw new AppError(
      "VALIDATION_ERROR",
      "Please check your cart and cash amount.",
      fieldErrors,
    );
  }

  const input = parsed.data;
  const mergedItems = normalizeAndMergeItems(input.items);
  const fingerprint = computeCheckoutFingerprint(
    mergedItems,
    input.cashReceivedMinor,
  );

  for (let attempt = 1; attempt <= MAX_TX_RETRIES; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        // 1. Idempotency check bound to cashier + canonical payload fingerprint
        const existingSale = await tx.sale.findUnique({
          where: { requestId: input.requestId },
          include: {
            items: { orderBy: { id: "asc" } },
            payment: true,
          },
        });

        if (existingSale) {
          if (
            existingSale.cashierId !== actor.id ||
            existingSale.requestFingerprint !== fingerprint
          ) {
            throw new AppError(
              "CONFLICT",
              "This checkout request ID was already used with different details.",
            );
          }

          if (!existingSale.payment) {
            throw new AppError(
              "INTERNAL_ERROR",
              "Recorded sale is missing payment details.",
            );
          }

          return mapSaleToReceiptDTO(
            existingSale,
            existingSale.items,
            existingSale.payment,
          );
        }

        // 1b. Require an open shift for CASHIER; attach open shift if present for MANAGER
        const openShift = await tx.shift.findFirst({
          where: { cashierId: actor.id, status: "OPEN" },
          select: { id: true },
        });

        if (actor.role === "CASHIER" && !openShift) {
          throw new AppError(
            "CONFLICT",
            "Please open a shift before checking out.",
          );
        }

        // 2. Load store snapshot & authoritative products
        const storeSettings = await tx.storeSettings.findUnique({
          where: { id: "default" },
        });

        const storeSnapshot: StoreSnapshotDTO = {
          storeName: storeSettings?.storeName || "Marvelle Cake",
          address: storeSettings?.address || "",
          contact: storeSettings?.contact || "",
          receiptFooter:
            storeSettings?.receiptFooter ||
            "Thank you for shopping at Marvelle Cake",
        };

        const currency = storeSettings?.currency || DEFAULT_CURRENCY;

        const productIds = mergedItems.map((i) => i.productId);
        const products = await tx.product.findMany({
          where: { id: { in: productIds } },
          select: {
            id: true,
            sku: true,
            name: true,
            unitName: true,
            priceMinor: true,
            stockQty: true,
            active: true,
          },
        });

        const productMap = new Map(products.map((p) => [p.id, p]));

        // 3. Validate product existence, active status, authoritative pricing, and integer totals
        let totalMinor = 0;
        const preparedLines: Array<{
          productId: string;
          skuSnapshot: string;
          nameSnapshot: string;
          unitNameSnapshot: string;
          unitPriceMinor: number;
          qty: number;
          lineTotalMinor: number;
        }> = [];

        for (const item of mergedItems) {
          const product = productMap.get(item.productId);
          if (!product || !product.active) {
            throw new AppError(
              "NOT_FOUND",
              "One or more products are unavailable or inactive.",
            );
          }

          if (product.priceMinor !== item.expectedPriceMinor) {
            throw new AppError(
              "PRICE_CHANGED",
              `Price changed for "${product.name}". Please review the updated price before checking out.`,
            );
          }

          const lineTotalMinor = product.priceMinor * item.qty;
          if (
            !Number.isSafeInteger(lineTotalMinor) ||
            lineTotalMinor > MAX_SAFE_MINOR_INT32
          ) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Line total exceeds supported monetary limit.",
            );
          }

          totalMinor += lineTotalMinor;
          if (
            !Number.isSafeInteger(totalMinor) ||
            totalMinor > MAX_SAFE_MINOR_INT32
          ) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Order total exceeds supported monetary limit.",
            );
          }

          preparedLines.push({
            productId: product.id,
            skuSnapshot: product.sku,
            nameSnapshot: product.name,
            unitNameSnapshot: product.unitName,
            unitPriceMinor: product.priceMinor,
            qty: item.qty,
            lineTotalMinor,
          });
        }

        if (input.cashReceivedMinor < totalMinor) {
          throw new AppError(
            "INSUFFICIENT_CASH",
            "Cash received is less than the order total.",
          );
        }

        const changeMinor = input.cashReceivedMinor - totalMinor;

        // 4. Conditional atomic stock decrement ordered by productId
        for (const line of preparedLines) {
          const updated = await tx.product.updateMany({
            where: {
              id: line.productId,
              active: true,
              stockQty: { gte: line.qty },
            },
            data: {
              stockQty: { decrement: line.qty },
            },
          });

          if (updated.count !== 1) {
            throw new AppError(
              "OUT_OF_STOCK",
              `Insufficient stock for "${line.nameSnapshot}".`,
            );
          }
        }

        // 5. Persist Sale, SaleItems, Payment, InventoryMovements, and AuditLog atomically
        const invoiceNo = generateInvoiceNo();
        const sale = await tx.sale.create({
          data: {
            invoiceNo,
            requestId: input.requestId,
            requestFingerprint: fingerprint,
            cashierId: actor.id,
            cashierNameSnapshot: actor.username,
            storeSnapshot: {
              storeName: storeSnapshot.storeName,
              address: storeSnapshot.address,
              contact: storeSnapshot.contact,
              receiptFooter: storeSnapshot.receiptFooter,
            },
            status: "COMPLETED",
            currency,
            totalMinor,
            shiftId: openShift?.id ?? null,
          },
        });

        const createdItems: ReceiptItemDTO[] = [];
        for (const line of preparedLines) {
          const createdItem = await tx.saleItem.create({
            data: {
              saleId: sale.id,
              productId: line.productId,
              skuSnapshot: line.skuSnapshot,
              nameSnapshot: line.nameSnapshot,
              unitNameSnapshot: line.unitNameSnapshot,
              unitPriceMinor: line.unitPriceMinor,
              qty: line.qty,
              lineTotalMinor: line.lineTotalMinor,
            },
          });
          createdItems.push(createdItem);

          await tx.inventoryMovement.create({
            data: {
              productId: line.productId,
              delta: -line.qty,
              reason: "POS_SALE",
              saleId: sale.id,
              actorId: actor.id,
            },
          });
        }

        const payment = await tx.payment.create({
          data: {
            saleId: sale.id,
            method: "CASH",
            amountMinor: totalMinor,
            receivedMinor: input.cashReceivedMinor,
            changeMinor,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: "SALE_COMPLETED",
            entityType: "Sale",
            entityId: sale.id,
            metadata: {
              invoiceNo: sale.invoiceNo,
              totalMinor: sale.totalMinor,
              itemCount: preparedLines.reduce((acc, l) => acc + l.qty, 0),
            },
          },
        });

        return mapSaleToReceiptDTO(sale, createdItems, payment);
      });
    } catch (err) {
      if (isRequestIdUniqueConflict(err)) {
        // Concurrent duplicate requestId: read committed sale and verify owner/fingerprint
        const committed = await loadReceiptByRequestId(prisma, input.requestId);
        if (committed) {
          if (
            committed.cashierId !== actor.id ||
            committed.requestFingerprint !== fingerprint
          ) {
            throw new AppError(
              "CONFLICT",
              "This checkout request ID was already used with different details.",
            );
          }
          return committed.receipt;
        }
      }

      if (isRetryableTxError(err) && attempt < MAX_TX_RETRIES) {
        continue;
      }

      throw err;
    }
  }

  throw new AppError(
    "TEMPORARY_UNAVAILABLE",
    "Checkout could not be completed due to high contention. Please retry.",
  );
}
