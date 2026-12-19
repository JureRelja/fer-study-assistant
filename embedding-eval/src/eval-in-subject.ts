// Step 2 of the flow: the user picked the subject, retrieval runs only inside it.
import { readFile } from "node:fs/promises";
const R = JSON.parse(await readFile("data/results.json", "utf8"));
const chunks = JSON.parse(await readFile("data/chunks.json", "utf8"));
const questions = JSON.parse(await readFile("data/questions.json", "utf8"));
const norm = (v: number[]) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
// reuse eval.ts's relevance by recomputing near-dups the same way
const sh = (t: string) => { const w = t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(Boolean); const s = new Set<string>(); for (let i = 0; i + 5 <= w.length; i++) s.add(w.slice(i, i + 5).join(" ")); return s; };
const jac = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
const S = new Map(chunks.map((c: any) => [c.id, sh(c.text)]));
const rel = new Map<number, Set<string>>();
for (const q of questions) {
  const t = chunks.filter((c: any) => c.url === q.url && c.pageFrom <= q.pageTo && c.pageTo >= q.pageFrom);
  const s = new Set(t.map((c: any) => c.id));
  for (const c of chunks) if (!s.has(c.id) && t.some((x: any) => jac(S.get(x.id)!, S.get(c.id)!) >= 0.5)) s.add(c.id);
  rel.set(q.qid, s);
}
for (const model of Object.keys(R)) {
  const emb = new Map<string, number[]>();
  for (const l of (await readFile(`data/emb/${model}.jsonl`, "utf8")).split("\n")) if (l) { const o = JSON.parse(l); emb.set(o.id, norm(o.v)); }
  const res = (qs: any[]) => {
    const ranks = qs.map((q) => {
      const qv = emb.get(`q:${q.qid}`)!;
      const ranked = chunks.filter((c: any) => c.subject === q.subject).map((c: any) => ({ id: c.id, s: dot(qv, emb.get(c.id)!) })).sort((a: any, b: any) => b.s - a.s);
      return ranked.findIndex((r: any) => rel.get(q.qid)!.has(r.id)) + 1;
    });
    const at = (k: number) => (ranks.filter((r) => r > 0 && r <= k).length / ranks.length * 100).toFixed(0) + "%";
    return `@1 ${at(1)}  @3 ${at(3)}  @5 ${at(5)}  @10 ${at(10)}  MRR ${(ranks.reduce((a, r) => a + (r ? 1 / r : 0), 0) / ranks.length).toFixed(2)}`;
  };
  console.log(model.padEnd(20), "normal:", res(questions.filter((q: any) => q.qid < 100)), "| bez dijakr.:", res(questions.filter((q: any) => q.qid >= 100)));
}
