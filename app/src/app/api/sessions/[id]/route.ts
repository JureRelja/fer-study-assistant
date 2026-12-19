import type { NextRequest } from "next/server";
import { getSession, isUuid } from "@/lib/server/chat";

// GET /api/sessions/:id?clientId=... -> session + all messages
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const clientId = req.nextUrl.searchParams.get("clientId");
  if (!isUuid(clientId) || !isUuid(id)) return Response.json({ error: "Invalid id" }, { status: 400 });
  try {
    return Response.json(await getSession(clientId, id));
  } catch {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
}
