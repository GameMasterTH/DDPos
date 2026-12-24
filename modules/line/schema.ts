import { z } from "zod";
import { getBangkokDateString } from "@/lib/time";

const maxEvents = 100;
const maxItems = 100;
const maxSkuLength = 64;
const maxQuantity = 10_000;
const maxEventAgeMs = 30 * 24 * 60 * 60 * 1000;
const maxTextLength = 23 + maxItems * (maxSkuLength + "*10000,".length);

const envelopeSchema = z.object({
  destination: z.literal("SIM-BOT"),
  events: z.array(z.unknown()).max(maxEvents),
});

const syntheticId = z.string().regex(/^SIM-[A-Za-z0-9_-]{1,64}$/)
  .refine(id => !/\s/.test(id));
const eventSchema = z.object({
  type: z.literal("message"),
  mode: z.literal("active").optional(),
  webhookEventId: syntheticId,
  timestamp: z.number().int().nonnegative(),
  source: z.object({ type: z.literal("user"), userId: syntheticId }),
  message: z.object({ type: z.literal("text"), text: z.string().max(maxTextLength) }),
  deliveryContext: z.object({ isRedelivery: z.boolean() }).optional(),
});

export type ParsedEvent = {
  eventId: string;
  destination: string;
  pickupAt: string;
  items: { sku: string; qty: number }[];
};

function parseOrder(command: string, now: Date): Pick<ParsedEvent, "pickupAt" | "items"> | null {
  const match = /^ORDER (\d{4}-\d{2}-\d{2}) ((?:[01]\d|2[0-3]):[0-5]\d) (\S+)$/.exec(command);
  if (!match || match[0] !== command) return null;
  const [, day, localTime, itemText] = match;
  const pickup = new Date(day + "T" + localTime + ":00+07:00");
  if (!Number.isFinite(pickup.getTime()) || pickup <= now || getBangkokDateString(pickup) !== day) {
    return null;
  }

  const segments = itemText.split(",");
  if (segments.length > maxItems) return null;
  const items: ParsedEvent["items"] = [];
  const seen = new Set<string>();
  for (const segment of segments) {
    const line = /^([^,*\s\p{Cc}\p{Cf}]+)\*([1-9]\d{0,4})$/u.exec(segment);
    if (!line || line[1].length > maxSkuLength || seen.has(line[1])) return null;
    const [, sku, quantity] = line;
    const qty = Number(quantity);
    if (qty > maxQuantity) return null;
    items.push({ sku, qty });
    seen.add(sku);
  }
  return { pickupAt: pickup.toISOString(), items };
}

export function parseEvents(body: Uint8Array, now: Date): ParsedEvent[] {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new Error("Invalid synthetic LINE webhook envelope.");
  }
  const envelope = envelopeSchema.safeParse(json);
  if (!envelope.success) throw new Error("Invalid synthetic LINE webhook envelope.");

  const events: ParsedEvent[] = [];
  const receivedAt = now.getTime();
  for (const candidate of envelope.data.events) {
    const parsed = eventSchema.safeParse(candidate);
    if (!parsed.success) continue;
    const { timestamp, webhookEventId, source, message } = parsed.data;
    if (timestamp > receivedAt || timestamp <= receivedAt - maxEventAgeMs) continue;
    const order = parseOrder(message.text, now);
    if (order) events.push({ eventId: webhookEventId, destination: source.userId, ...order });
  }
  return events;
}
