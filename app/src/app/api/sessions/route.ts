import type { NextRequest } from "next/server";
import { isUuid, listSessions } from "@/lib/server/chat";

// GET /api/sessions?clientId=... -> the browser's conversations, newest first
export async function GET(req: NextRequest) {
  const clientId = req.nextUrl.searchParams.get("clientId");
  if (!isUuid(clientId)) return Response.json({ error: "Invalid clientId" }, { status: 400 });
  try {
    return Response.json(await listSessions(clientId));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
