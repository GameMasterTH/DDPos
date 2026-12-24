import { getDb } from "@/lib/server/db";
import { lineSimulation } from "@/lib/server/env";
import { verifySignature } from "@/modules/line/signature";
import { parseEvents } from "@/modules/line/schema";
import { receiveEvents } from "@/modules/line/service";

const limit = 256 * 1024;
const empty = (status: number) => new Response(null, { status });

export async function POST(request: Request) {
  const config = lineSimulation();
  const url = new URL(request.url);
  if (!config || url.pathname !== "/api/line/webhook" || url.search ||
      !["localhost","127.0.0.1"].includes(url.hostname)) return empty(404);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return empty(415);
  const reader = request.body?.getReader();
  if (!reader) return empty(400);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) { await reader.cancel(); return empty(413); }
      chunks.push(value);
    }
  } catch { return empty(400); }
  const body = Buffer.concat(chunks);
  if (!verifySignature(body, request.headers.get("x-line-signature"), config.secret)) return empty(401);
  let events;
  try { events = parseEvents(body, new Date()); }
  catch { return empty(400); }
  try { await receiveEvents(getDb(), events); }
  catch { return empty(503); }
  return empty(200);
}
