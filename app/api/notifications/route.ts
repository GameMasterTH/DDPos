import { getSession } from "@/lib/server/auth";
import { listNotifications, markNotificationRead } from "@/lib/server/notifications";

const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const session = await getSession();
  if (!session) return Response.json({ error: "Authentication required." }, { status: 401, headers });
  return Response.json(await listNotifications(session.user), { headers });
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return Response.json({ error: "Authentication required." }, { status: 401, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return Response.json({ error: "Expected JSON." }, { status: 415, headers });
  }

  const payload: unknown = await request.json().catch(() => null);
  const id = payload && typeof payload === "object" && "id" in payload ? payload.id : null;
  if (typeof id !== "string" || !id.trim() || id.length > 100) {
    return Response.json({ error: "Invalid notification ID." }, { status: 400, headers });
  }

  const found = await markNotificationRead(session.user, id);
  if (!found) return Response.json({ error: "Notification not found." }, { status: 404, headers });
  return Response.json({ ok: true }, { headers });
}
