import { getSession } from "@/lib/server/auth";
import { globalSearch } from "@/lib/server/global-search";

export async function GET(request: Request) {
  const session = await getSession();
  const headers = { "Cache-Control": "private, no-store" };
  if (!session) return Response.json({ error: "Authentication required." }, { status: 401, headers });

  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (!query || query.length > 100) {
    return Response.json({ error: "Invalid search query." }, { status: 400, headers });
  }

  return Response.json(await globalSearch(session.user, query), { headers });
}
