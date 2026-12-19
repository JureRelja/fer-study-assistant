// Loads the embedding-eval sample (chunks + cached voyage-4 embeddings) into Supabase.
// Usage: npx tsx --env-file=.env.local scripts/ingest-sample.ts
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const EVAL = "../embedding-eval/data";
const MODEL = "voyage-4";

const decodeEntities = (s: string) =>
  s.replace(/&scaron;/g, "š").replace(/&Scaron;/g, "Š").replace(/&ccaron;/g, "č").replace(/&zcaron;/g, "ž").replace(/&amp;/g, "&");

async function main() {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false },
  });

  const chunks: any[] = JSON.parse(await readFile(`${EVAL}/chunks.json`, "utf8"));
  const emb = new Map<string, number[]>();
  for (const line of (await readFile(`${EVAL}/emb/${MODEL}.jsonl`, "utf8")).split("\n")) {
    if (line) { const o = JSON.parse(line); emb.set(o.id, o.v); }
  }

  // subject titles from the research CSV (code,title,...)
  const titles = new Map<string, string>();
  for (const line of (await readFile("../subjects.csv", "utf8")).split("\n").slice(1)) {
    const m = line.match(/^([^,]+),("(?:[^"]|"")*"|[^,]*)/);
    if (m) titles.set(m[1], decodeEntities(m[2].replace(/^"|"$/g, "").replace(/""/g, '"')));
  }

  const codes = [...new Set(chunks.map((c) => c.subject))];
  const { error: subjErr } = await db.from("subjects").upsert(
    codes.map((code) => ({ code, title: titles.get(code) ?? code, url: `https://www.fer.unizg.hr/predmet/${code}` })),
  );
  if (subjErr) throw subjErr;

  const rows = chunks.filter((c) => emb.has(c.id)).map((c) => ({
    subject_code: c.subject,
    source_key: c.id,
    doc_title: c.title,
    folder: c.folder || null,
    url: c.url,
    page_from: c.pageFrom,
    page_to: c.pageTo,
    content: c.text,
    embedding: JSON.stringify(emb.get(c.id)),
    embedding_model: MODEL,
  }));

  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from("chunks").upsert(rows.slice(i, i + 200), { onConflict: "source_key" });
    if (error) throw error;
    process.stdout.write(`\rchunks ${Math.min(i + 200, rows.length)}/${rows.length}`);
  }
  console.log(`\nsubjects: ${codes.length}, chunks: ${rows.length}`);
}

main();
