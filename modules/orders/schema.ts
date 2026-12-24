import { z } from "zod";

const id = z.string().trim().min(1).max(128);
const requestId = z.string().uuid();
const line = z.strictObject({ productId: id, qty: z.number().int().min(1).max(10000) });

export const draftSchema = z.strictObject({
  requestId,
  pickupAt: z.iso.datetime({ offset: true }).transform(s => new Date(s).toISOString()),
  items: z.array(line).min(1).max(100)
    .refine(items => new Set(items.map(i => i.productId)).size === items.length)
    .transform(items => items.sort((a,b) => a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0)),
});
export const transitionSchema = z.strictObject({ requestId, orderId: id, revision: z.number().int().positive() });
export type OrderDraft = z.input<typeof draftSchema>;
export type OrderTransition = z.input<typeof transitionSchema>;

export const confirmSchema = transitionSchema.extend({ expectedQuote: z.string().length(64).optional() });
export const fulfillSchema = transitionSchema.extend({ cashReceivedMinor: z.number().int().nonnegative().max(2000000000) });
