import "server-only";
import { createClient } from "@supabase/supabase-js";

// Server-only Supabase client (secret key). Tables and search functions are not
// reachable with the publishable key, so all data access goes through here.
export const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
  auth: { persistSession: false },
});

// voyage-4 query embedding (1024 dims), same settings as the ingested documents.
export async function embedQuery(text: string): Promise<number[]> {
  const r = await fetch("https://api.voyageai.com/v1/embeddings", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.VOYAGE_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "voyage-4", input: [text], input_type: "query", output_dimension: 1024 }),
  });
  if (!r.ok) throw new Error(`Voyage ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return j.data[0].embedding;
}

export type LlmMessage = { role: "user" | "assistant"; text: string };

// Streams answer text from Gemini (REST, server-sent events).
export async function* streamGemini(system: string, messages: LlmMessage[]): AsyncGenerator<string> {
  const model = process.env.GEMINI_MODEL || "gemini-flash-latest";
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY!, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.text }] })),
      }),
    },
  );
  if (!r.ok || !r.body) {
    let msg = `Gemini ${r.status}`;
    try { msg += `: ${(await r.json()).error?.message ?? ""}`; } catch {}
    throw new Error(msg);
  }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const parts = JSON.parse(line.slice(5)).candidates?.[0]?.content?.parts ?? [];
      for (const p of parts) if (p.text && !p.thought) yield p.text;
    }
  }
}
