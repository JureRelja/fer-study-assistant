// Sanity check: runs the eval questions through the SQL search functions.
// Usage: npx tsx --env-file=.env.local scripts/check-search.ts
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
const qs: any[] = JSON.parse(await readFile("../embedding-eval/data/questions.json", "utf8"));
const emb = new Map<string, number[]>();
for (const l of (await readFile("../embedding-eval/data/emb/voyage-4.jsonl", "utf8")).split("\n")) if (l) { const o = JSON.parse(l); emb.set(o.id, o.v); }

let s1 = 0, s5 = 0, doc5 = 0, n = 0;
const t0 = Date.now();
for (const q of qs.filter((q) => q.qid < 100)) {
  const v = JSON.stringify(emb.get(`q:${q.qid}`));
  const { data: subj, error } = await db.rpc("match_subjects", { query_embedding: v });
  if (error) throw error;
  const pos = subj.findIndex((s: any) => s.subject_code === q.subject) + 1;
  if (pos === 1) s1++; if (pos >= 1 && pos <= 5) s5++;
  const { data: ch, error: e2 } = await db.rpc("match_chunks", { query_embedding: v, p_subject_code: q.subject, match_count: 5 });
  if (e2) throw e2;
  if (ch.some((c: any) => c.url === q.url)) doc5++;
  n++;
}
const pct = (x: number) => `${(100 * x / n).toFixed(1)}%`;
console.log({ n, "subject@1": pct(s1), "subject@5": pct(s5), "doc in top5 (in subject)": pct(doc5), avgMsPerQuestion: Math.round((Date.now() - t0) / n) });
