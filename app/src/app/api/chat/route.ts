import { answerStream, isUuid, startSession } from "@/lib/server/chat";

// POST { clientId, text }                      -> JSON { sessionId, options }   (new conversation)
// POST { clientId, sessionId, subjectCode }    -> NDJSON stream (answer the pending question)
// POST { clientId, sessionId, text }           -> NDJSON stream (follow-up question)
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const { clientId, sessionId, subjectCode } = body ?? {};
  const text = typeof body?.text === "string" ? body.text.trim().slice(0, 2000) : undefined;

  if (!isUuid(clientId)) return Response.json({ error: "Invalid clientId" }, { status: 400 });
  try {
    if (!sessionId) {
      if (!text) return Response.json({ error: "Empty question" }, { status: 400 });
      return Response.json(await startSession(clientId, text));
    }
    if (!isUuid(sessionId)) return Response.json({ error: "Invalid sessionId" }, { status: 400 });
    if (!text && typeof subjectCode !== "string") return Response.json({ error: "Nothing to answer" }, { status: 400 });
    const stream = await answerStream(clientId, sessionId, { text, subjectCode });
    return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
