import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient, SaleStatus } from "@/generated/prisma/client";
import {
  DEFAULT_CURRENCY,
  DEFAULT_TIMEZONE,
  MAX_SAFE_MINOR_INT32,
} from "@/lib/currency";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { evaluatePromotionsForCart } from "@/modules/promotions/engine";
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

export interface ReceiptDiscountDTO {
  id: string;
  promotionNameSnapshot: string;
  promotionType: string;
  discountMinor: number;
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
  discountMinor?: number;
  netLineTotalMinor?: number | null;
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
  grossTotalMinor?: number;
  discountTotalMinor?: number;
  totalMinor: number;
  discounts?: ReceiptDiscountDTO[];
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
  expectedDiscountMinor?: number,
): string {
  const base = JSON.stringify({
    items: mergedItems.map((i) => [i.productId, i.qty, i.expectedPriceMinor]),
    cashReceivedMinor,
  });
  const canonical =
    expectedDiscountMinor === undefined
      ? base
      : `${base}|v2|discount:${expectedDiscountMinor}`;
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
      discounts: { orderBy: { id: "asc" } },
    },
  });

  if (!sale || !sale.payment) {
    return null;
  }

  return {
    cashierId: sale.cashierId,
    requestFingerprint: sale.requestFingerprint,
    receipt: mapSaleToReceiptDTO(
      sale,
      sale.items,
      sale.payment,
      sale.discounts,
    ),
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
    grossTotalMinor?: number | null;
    discountTotalMinor?: number;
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
  discounts?: ReceiptDiscountDTO[],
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
      ...(item.discountMinor !== undefined
        ? { discountMinor: item.discountMinor }
        : {}),
      ...(item.netLineTotalMinor !== undefined &&
      item.netLineTotalMinor !== null
        ? { netLineTotalMinor: item.netLineTotalMinor }
        : {}),
    })),
    totalItems,
    subtotalMinor: sale.grossTotalMinor ?? sale.totalMinor,
    grossTotalMinor: sale.grossTotalMinor ?? sale.totalMinor,
    discountTotalMinor: sale.discountTotalMinor ?? 0,
    totalMinor: sale.totalMinor,
    ...(discounts
      ? {
          discounts: discounts.map((d) => ({
            id: d.id,
            promotionNameSnapshot: d.promotionNameSnapshot,
            promotionType: d.promotionType,
            discountMinor: d.discountMinor,
          })),
        }
      : {}),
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
    input.expectedDiscountMinor,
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
            discounts: { orderBy: { id: "asc" } },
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
            existingSale.discounts,
          );
        }

        // 1b. Require an open shift for CASHIER; lock open shift if present to serialize with shift close
        const openShiftRows = await tx.$queryRaw<
          Array<{ id: string; status: "OPEN" | "CLOSED" }>
        >`
          SELECT "id", "status"
          FROM "Shift"
          WHERE "cashierId" = ${actor.id} AND "status" = 'OPEN'
          ORDER BY "id" ASC
          FOR UPDATE
        `;
        const openShift =
          openShiftRows[0]?.status === "OPEN" ? openShiftRows[0] : null;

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
        // Lock involved Product rows in deterministic ascending order (Shift -> Product)
        // so bundle configuration / isBundle cannot change mid-checkout before stock decrement.
        if (productIds.length > 0) {
          await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id"
            FROM "Product"
            WHERE "id" = ANY(${productIds})
            ORDER BY "id" ASC
            FOR UPDATE
          `;
        }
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
            isBundle: true,
            bundleComponents: {
              select: {
                componentProductId: true,
                qty: true,
                componentProduct: {
                  select: {
                    id: true,
                    sku: true,
                    name: true,
                    stockQty: true,
                    active: true,
                  },
                },
              },
            },
          },
        });

        const productMap = new Map(products.map((p) => [p.id, p]));

        // 3. Validate product existence, active status, authoritative pricing, and integer totals
        let grossTotalMinor = 0;
        const preparedLines: Array<{
          productId: string;
          skuSnapshot: string;
          nameSnapshot: string;
          unitNameSnapshot: string;
          unitPriceMinor: number;
          qty: number;
          lineTotalMinor: number;
          bundleComponentsSnapshot?: Array<{
            productId: string;
            skuSnapshot: string;
            nameSnapshot: string;
            qty: number;
          }>;
        }> = [];
        const stockDecrementPlan = new Map<string, number>();
        const stockProductNames = new Map<string, string>();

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

          grossTotalMinor += lineTotalMinor;
          if (
            !Number.isSafeInteger(grossTotalMinor) ||
            grossTotalMinor > MAX_SAFE_MINOR_INT32
          ) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Order total exceeds supported monetary limit.",
            );
          }

          let bundleComponentsSnapshot:
            | Array<{
                productId: string;
                skuSnapshot: string;
                nameSnapshot: string;
                qty: number;
              }>
            | undefined;

          if (product.isBundle) {
            if (product.bundleComponents.length === 0) {
              throw new AppError(
                "CONFLICT",
                `Bundle "${product.name}" has no components configured.`,
              );
            }

            bundleComponentsSnapshot = product.bundleComponents.map((comp) => {
              if (!comp.componentProduct.active) {
                throw new AppError(
                  "CONFLICT",
                  `Bundle "${product.name}" contains an inactive component "${comp.componentProduct.name}".`,
                );
              }
              const componentQty = comp.qty * item.qty;
              stockDecrementPlan.set(
                comp.componentProductId,
                (stockDecrementPlan.get(comp.componentProductId) ?? 0) +
                  componentQty,
              );
              stockProductNames.set(
                comp.componentProductId,
                comp.componentProduct.name,
              );
              return {
                productId: comp.componentProductId,
                skuSnapshot: comp.componentProduct.sku,
                nameSnapshot: comp.componentProduct.name,
                qty: componentQty,
              };
            });
          } else {
            stockDecrementPlan.set(
              product.id,
              (stockDecrementPlan.get(product.id) ?? 0) + item.qty,
            );
            stockProductNames.set(product.id, product.name);
          }

          preparedLines.push({
            productId: product.id,
            skuSnapshot: product.sku,
            nameSnapshot: product.name,
            unitNameSnapshot: product.unitName,
            unitPriceMinor: product.priceMinor,
            qty: item.qty,
            lineTotalMinor,
            bundleComponentsSnapshot,
          });
        }

        // 3b. Evaluate active promotions authoritatively inside the transaction
        const activePromotions = await tx.promotion.findMany({
          where: { active: true },
        });
        const pricing = evaluatePromotionsForCart(
          preparedLines.map((line) => ({
            productId: line.productId,
            unitPriceMinor: line.unitPriceMinor,
            qty: line.qty,
          })),
          activePromotions,
          new Date(),
        );

        if (
          input.expectedDiscountMinor !== undefined &&
          input.expectedDiscountMinor !== pricing.discountTotalMinor
        ) {
          throw new AppError(
            "PRICE_CHANGED",
            "Promotion discount has changed. Please review the updated total and try again.",
          );
        }

        if (
          input.expectedDiscountMinor === undefined &&
          pricing.discountTotalMinor > 0
        ) {
          throw new AppError(
            "PRICE_CHANGED",
            "A promotion applies to your cart. Please refresh and review the updated total.",
          );
        }

        const totalMinor = pricing.netTotalMinor;

        if (input.cashReceivedMinor < totalMinor) {
          throw new AppError(
            "INSUFFICIENT_CASH",
            "Cash received is less than the order total.",
          );
        }

        const changeMinor = input.cashReceivedMinor - totalMinor;

        // 4. Conditional atomic stock decrement ordered by real productId
        const sortedStockDecrements = [...stockDecrementPlan.entries()].sort(
          ([a], [b]) => a.localeCompare(b),
        );

        for (const [productId, requiredQty] of sortedStockDecrements) {
          const updated = await tx.product.updateMany({
            where: {
              id: productId,
              stockQty: { gte: requiredQty },
            },
            data: {
              stockQty: { decrement: requiredQty },
            },
          });

          if (updated.count !== 1) {
            throw new AppError(
              "OUT_OF_STOCK",
              `Insufficient stock for "${stockProductNames.get(productId) ?? productId}".`,
            );
          }
        }

        // 5. Persist Sale, SaleItems, SaleDiscounts, Payment, InventoryMovements, and AuditLog atomically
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
            grossTotalMinor: pricing.grossTotalMinor,
            discountTotalMinor: pricing.discountTotalMinor,
            totalMinor,
            shiftId: openShift?.id ?? null,
          },
        });

        const createdItems: ReceiptItemDTO[] = [];
        for (const line of preparedLines) {
          const lineDiscountMinor = pricing.lineDiscounts[line.productId] ?? 0;
          const lineNetTotalMinor =
            pricing.lineNetTotals[line.productId] ?? line.lineTotalMinor;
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
              discountMinor: lineDiscountMinor,
              netLineTotalMinor: lineNetTotalMinor,
              ...(line.bundleComponentsSnapshot
                ? {
                    bundleComponentsSnapshot:
                      line.bundleComponentsSnapshot as Prisma.InputJsonValue,
                  }
                : {}),
            },
          });
          createdItems.push(createdItem);
        }

        for (const [productId, requiredQty] of sortedStockDecrements) {
          await tx.inventoryMovement.create({
            data: {
              productId,
              delta: -requiredQty,
              reason: "SALE",
              saleId: sale.id,
              actorId: actor.id,
            },
          });
        }

        const createdDiscounts: ReceiptDiscountDTO[] = [];
        for (const discount of pricing.appliedDiscounts) {
          const createdDiscount = await tx.saleDiscount.create({
            data: {
              saleId: sale.id,
              promotionId: discount.promotionId,
              promotionNameSnapshot: discount.promotionNameSnapshot,
              promotionType: discount.promotionType,
              ruleVersion: discount.ruleVersion,
              discountMinor: discount.discountMinor,
              ruleSnapshot: discount.ruleSnapshot as Prisma.InputJsonValue,
            },
          });
          createdDiscounts.push(createdDiscount);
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
              grossTotalMinor: sale.grossTotalMinor,
              discountTotalMinor: sale.discountTotalMinor,
              totalMinor: sale.totalMinor,
              itemCount: preparedLines.reduce((acc, l) => acc + l.qty, 0),
            },
          },
        });

        return mapSaleToReceiptDTO(
          sale,
          createdItems,
          payment,
          createdDiscounts,
        );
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
