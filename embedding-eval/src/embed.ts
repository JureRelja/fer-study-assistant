// Embeds all chunks + questions with each model. Cached in data/emb/<model>.jsonl (resumable).
// Usage: npx tsx --env-file=.env src/embed.ts [voyage-4|gemini-embedding-2 ...]
import { appendFile, mkdir, readFile } from "node:fs/promises";
import type { Chunk } from "./chunk.ts";

const DIM = 1024;
type Item = { id: string; text: string; kind: "doc" | "query"; title?: string };
type Embedder = { batch: number; embed: (items: Item[]) => Promise<number[][]> };

async function withRetry<T>(label: string, fn: () => Promise<Response>, parse: (j: any) => T): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fn();
    if (r.ok) return parse(await r.json());
    const body = await r.text();
    if ((r.status === 429 || r.status >= 500) && attempt < 8) {
      const wait = Number(r.headers.get("retry-after")) * 1000 || Math.min(60_000, 2000 * 2 ** attempt);
      console.warn(`${label}: ${r.status}, retry in ${wait / 1000}s`);
      await new Promise((res) => setTimeout(res, wait));
      continue;
    }
    throw new Error(`${label}: ${r.status} ${body.slice(0, 500)}`);
  }
}

const voyage = (model: string): Embedder => ({
  batch: 64,
  // Voyage only allows one input_type per request, so callers never mix docs and queries in a batch.
  embed: (items) =>
    withRetry(model, () => fetch("https://api.voyageai.com/v1/embeddings", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.VOYAGE_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model, input: items.map((i) => i.text), output_dimension: DIM,
        input_type: items[0].kind === "query" ? "query" : "document",
      }),
    }), (j) => j.data.sort((a: any, b: any) => a.index - b.index).map((d: any) => d.embedding)),
});

// gemini-embedding-2 has no taskType; asymmetric search uses text prefixes (per Google's docs).
const gemini = (model: string): Embedder => ({
  batch: 50,
  embed: (items) =>
    withRetry(model, () => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents`, {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY!, "content-type": "application/json" },
      body: JSON.stringify({
        requests: items.map((i) => ({
          model: `models/${model}`, output_dimensionality: DIM,
          content: { parts: [{ text: i.kind === "query"
            ? `task: search result | query: ${i.text}`
            : `title: ${i.title || "none"} | text: ${i.text}` }] },
        })),
      }),
    }), (j) => j.embeddings.map((e: any) => e.values)),
});

const MODELS: Record<string, Embedder> = {
  "voyage-4": voyage("voyage-4"),
  "voyage-4-large": voyage("voyage-4-large"),
  "gemini-embedding-2": gemini("gemini-embedding-2"),
};

async function loadDone(file: string) {
  try {
    return new Set((await readFile(file, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l).id as string));
  } catch { return new Set<string>(); }
}

async function main() {
  const chunks: Chunk[] = JSON.parse(await readFile("data/chunks.json", "utf8"));
  const questions = JSON.parse(await readFile("data/questions.json", "utf8"));
  const docs: Item[] = chunks.map((c) => ({ id: c.id, text: c.text, kind: "doc", title: `${c.subject} – ${c.title}` }));
  const queries: Item[] = questions.map((q: any) => ({ id: `q:${q.qid}`, text: q.q, kind: "query" }));
  await mkdir("data/emb", { recursive: true });

  for (const name of process.argv.slice(2).length ? process.argv.slice(2) : ["voyage-4", "gemini-embedding-2"]) {
    const m = MODELS[name];
    if (!m) throw new Error(`unknown model ${name}`);
    const file = `data/emb/${name}.jsonl`;
    const done = await loadDone(file);
    // SLOW=1: for Voyage accounts without a payment method (3 requests/min, 10K tokens/min)
    const slow = process.env.SLOW === "1";
    const estTokens = (s: string) => Math.ceil(s.length / 3);
    for (const group of [queries, docs]) {
      const todo = group.filter((i) => !done.has(i.id));
      let i = 0;
      while (i < todo.length) {
        const batch: Item[] = [];
        let tok = 0;
        while (i < todo.length && batch.length < m.batch) {
          const t = estTokens(todo[i].text);
          if (slow && batch.length && tok + t > 8500) break;
          batch.push(todo[i]); tok += t; i++;
        }
        const started = Date.now();
        const vecs = await m.embed(batch);
        await appendFile(file, batch.map((b, k) => JSON.stringify({ id: b.id, v: vecs[k] })).join("\n") + "\n");
        process.stdout.write(`\r${name}: ${group === queries ? "queries" : "docs"} ${i}/${todo.length}   `);
        if (slow) await new Promise((r) => setTimeout(r, Math.max(0, 61_000 - (Date.now() - started))));
      }
    }
    console.log(`\n${name}: done`);
  }
}

main();
