import "server-only";
import { db, embedQuery, streamGemini, type LlmMessage } from "./clients";
import type { MessageContent, Source, StreamEvent, SubjectOption } from "@/lib/types";

type SubjectMatch = { subject_code: string; title: string; score: number };
type ChunkMatch = { id: number; doc_title: string; url: string; page_from: number; page_to: number; content: string };
type StoredMessage = { role: "user" | "assistant"; content: MessageContent };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

async function ownedSession(sessionId: string, clientId: string) {
  const { data, error } = await db
    .from("sessions")
    .select("id, subject_code, subjects(title)")
    .eq("id", sessionId)
    .eq("client_id", clientId)
    .single();
  if (error || !data) throw new Error("Session not found");
  return data as unknown as { id: string; subject_code: string | null; subjects: { title: string } | null };
}

async function addMessage(sessionId: string, role: "user" | "assistant" | "system", content: MessageContent, chunkIds: number[] = []) {
  const { error } = await db.from("messages").insert({ session_id: sessionId, role, content, chunk_ids: chunkIds });
  if (error) throw error;
  await db.from("sessions").update({ updated_at: new Date().toISOString() }).eq("id", sessionId);
}

// Step 1: new conversation. Store the question and suggest up to 5 subjects.
export async function startSession(clientId: string, text: string) {
  const { data: session, error } = await db
    .from("sessions")
    .insert({ client_id: clientId, title: text.slice(0, 80) })
    .select("id")
    .single();
  if (error) throw error;
  await addMessage(session.id, "user", { kind: "text", text });

  const { data, error: e2 } = await db.rpc("match_subjects", { query_embedding: JSON.stringify(await embedQuery(text)) });
  if (e2) throw e2;
  const options: SubjectOption[] = ((data ?? []) as SubjectMatch[]).map((s) => ({ code: s.subject_code, title: s.title, score: s.score }));
  await addMessage(session.id, "system", { kind: "options", options });
  return { sessionId: session.id as string, options };
}

const systemPrompt = (subjectTitle: string, context: string) => `Ti si asistent za učenje za studente FER-a (Fakultet elektrotehnike i računarstva, Zagreb), za predmet "${subjectTitle}".

Odgovaraj na jeziku na kojem je pitanje postavljeno (obično hrvatski). Oslanjaj se na priložene materijale predmeta. Kad koristiš neki izvor, citiraj ga brojem u uglatim zagradama, npr. [2]. Ako materijali ne sadrže odgovor, reci to otvoreno i ponudi opće objašnjenje, jasno naznačeno da ne dolazi iz materijala predmeta. Formule piši čitljivo. Budi jasan i pedagoški: objasni intuiciju, a ne samo definiciju.

Materijali predmeta:
${context}`;

// Step 2+: answer inside the session's subject. Optionally sets the subject first
// (the user clicked an option) or appends a follow-up question.
export async function answerStream(
  clientId: string,
  sessionId: string,
  input: { text?: string; subjectCode?: string },
): Promise<ReadableStream<Uint8Array>> {
  let session = await ownedSession(sessionId, clientId);

  if (input.subjectCode) {
    const { error } = await db.from("sessions").update({ subject_code: input.subjectCode }).eq("id", sessionId);
    if (error) throw error;
    await addMessage(sessionId, "system", { kind: "subject", code: input.subjectCode });
    session = await ownedSession(sessionId, clientId);
  }
  if (!session.subject_code) throw new Error("Choose a subject first");
  if (input.text) await addMessage(sessionId, "user", { kind: "text", text: input.text });

  const { data: history } = await db
    .from("messages")
    .select("role, content")
    .eq("session_id", sessionId)
    .in("role", ["user", "assistant"])
    .order("id", { ascending: true });
  const turns: LlmMessage[] = ((history ?? []) as StoredMessage[])
    .flatMap((m) => (m.content.kind === "text" || m.content.kind === "answer" ? [{ role: m.role, text: m.content.text }] : []))
    .slice(-12);

  // Retrieval query: the latest question, plus the previous one so short follow-ups keep their context.
  const userTurns = turns.filter((t) => t.role === "user").map((t) => t.text);
  const retrievalQuery = userTurns.slice(-2).join("\n");
  const { data: chunks, error } = await db.rpc("match_chunks", {
    query_embedding: JSON.stringify(await embedQuery(retrievalQuery)),
    p_subject_code: session.subject_code,
    match_count: 8,
  });
  if (error) throw error;
  const found = (chunks ?? []) as ChunkMatch[];

  const sources: Source[] = found.map((c, i) => ({
    n: i + 1, chunkId: c.id, title: c.doc_title, url: c.url,
    pages: c.page_from === c.page_to ? `${c.page_from}` : `${c.page_from}–${c.page_to}`,
  }));
  const context = found
    .map((c, i) => `[${i + 1}] ${c.doc_title}, str. ${sources[i].pages}\n${c.content}`)
    .join("\n\n---\n\n");
  const system = systemPrompt(session.subjects?.title ?? session.subject_code, context);

  const enc = new TextEncoder();
  const send = (c: ReadableStreamDefaultController<Uint8Array>, e: StreamEvent) => c.enqueue(enc.encode(JSON.stringify(e) + "\n"));

  return new ReadableStream({
    async start(controller) {
      send(controller, { type: "sources", sources });
      let text = "";
      try {
        for await (const delta of streamGemini(system, turns)) {
          text += delta;
          send(controller, { type: "delta", text: delta });
        }
        await addMessage(sessionId, "assistant", { kind: "answer", text, sources }, sources.map((s) => s.chunkId));
        send(controller, { type: "done" });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        await addMessage(sessionId, "assistant", { kind: "answer", text, sources, error: message }, sources.map((s) => s.chunkId));
        send(controller, { type: "error", message });
      }
      controller.close();
    },
  });
}

export async function listSessions(clientId: string) {
  const { data, error } = await db
    .from("sessions")
    .select("id, title, subject_code, updated_at, subjects(title)")
    .eq("client_id", clientId)
    .order("updated_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return data;
}

export async function getSession(clientId: string, sessionId: string) {
  const session = await ownedSession(sessionId, clientId);
  const { data, error } = await db
    .from("messages")
    .select("id, role, content")
    .eq("session_id", sessionId)
    .order("id", { ascending: true });
  if (error) throw error;
  return { session: { id: session.id, subjectCode: session.subject_code, subjectTitle: session.subjects?.title ?? null }, messages: data };
}
