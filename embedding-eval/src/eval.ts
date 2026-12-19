// Evaluates retrieval quality per model on Croatian questions.
// Usage: npx tsx src/eval.ts [model ...]   (defaults to every complete model in data/emb)
import { readFile, readdir, writeFile } from "node:fs/promises";
import type { Chunk } from "./chunk.ts";

type Q = { qid: number; q: string; subject: string; url: string; pageFrom: number; pageTo: number; sourceLang: "hr" | "en" };

const norm = (v: number[]) => { const n = Math.hypot(...v); return Float32Array.from(v, (x) => x / n); };
const dot = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

// near-duplicate detection: the same slide often exists in several years' PDFs
const shingles = (t: string) => {
  const w = t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(Boolean);
  const s = new Set<string>();
  for (let i = 0; i + 5 <= w.length; i++) s.add(w.slice(i, i + 5).join(" "));
  return s;
};
const jaccard = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let inter = 0; for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
};

async function loadEmb(model: string) {
  const m = new Map<string, Float32Array>();
  for (const l of (await readFile(`data/emb/${model}.jsonl`, "utf8")).split("\n")) if (l) { const o = JSON.parse(l); m.set(o.id, norm(o.v)); }
  return m;
}

async function main() {
  const chunks: Chunk[] = JSON.parse(await readFile("data/chunks.json", "utf8"));
  const questions: Q[] = JSON.parse(await readFile("data/questions.json", "utf8"));
  const sh = new Map(chunks.map((c) => [c.id, shingles(c.text)]));

  // relevant set per question: target chunk(s) on those pages + near-duplicates anywhere
  const relevant = new Map<number, Set<string>>();
  for (const q of questions) {
    const targets = chunks.filter((c) => c.url === q.url && c.pageFrom <= q.pageTo && c.pageTo >= q.pageFrom);
    const rel = new Set(targets.map((c) => c.id));
    for (const c of chunks) if (!rel.has(c.id) && targets.some((t) => jaccard(sh.get(t.id)!, sh.get(c.id)!) >= 0.5)) rel.add(c.id);
    relevant.set(q.qid, rel);
  }

  let models = process.argv.slice(2);
  if (!models.length) models = (await readdir("data/emb")).filter((f) => f.endsWith(".jsonl")).map((f) => f.replace(".jsonl", ""));

  const report: any = {};
  for (const model of models) {
    const emb = await loadEmb(model);
    const docs = chunks.filter((c) => emb.has(c.id));
    if (docs.length < chunks.length) { console.log(`${model}: only ${docs.length}/${chunks.length} chunks embedded, skipping`); continue; }

    const rows = questions.map((q) => {
      const qv = emb.get(`q:${q.qid}`)!;
      const ranked = docs.map((c) => ({ c, s: dot(qv, emb.get(c.id)!) })).sort((a, b) => b.s - a.s);
      const rel = relevant.get(q.qid)!;
      const rank = ranked.findIndex((r) => rel.has(r.c.id)) + 1; // 0 = not found
      const docRank = ranked.findIndex((r) => r.c.url === q.url) + 1;
      // subject routing: among the top 50 chunks, score each subject by the sum of its 3 best similarities
      const per: Record<string, number[]> = {};
      for (const r of ranked.slice(0, 50)) (per[r.c.subject] ??= []).push(r.s);
      const subjRank = Object.entries(per)
        .map(([s, xs]) => [s, xs.slice(0, 3).reduce((a, b) => a + b, 0)] as const)
        .sort((a, b) => b[1] - a[1]).map(([s]) => s);
      return {
        qid: q.qid, q: q.q, lang: q.sourceLang, subject: q.subject, rank, docRank,
        subjPos: subjRank.indexOf(q.subject) + 1, subjTop3: subjRank.slice(0, 3),
        top1: `${ranked[0].c.subject} | ${ranked[0].c.title} p${ranked[0].c.pageFrom}`,
      };
    });

    const agg = (rs: typeof rows) => {
      const n = rs.length, f = (p: (r: (typeof rows)[0]) => boolean) => +(rs.filter(p).length / n).toFixed(3);
      return {
        n,
        "chunk@1": f((r) => r.rank === 1), "chunk@5": f((r) => r.rank > 0 && r.rank <= 5), "chunk@10": f((r) => r.rank > 0 && r.rank <= 10),
        MRR: +(rs.reduce((a, r) => a + (r.rank && r.rank <= 100 ? 1 / r.rank : 0), 0) / n).toFixed(3),
        "doc@5": f((r) => r.docRank > 0 && r.docRank <= 5),
        "subject@1": f((r) => r.subjPos === 1), "subject@3": f((r) => r.subjPos > 0 && r.subjPos <= 3),
      };
    };
    const normal = rows.filter((r) => r.qid < 100), plain = rows.filter((r) => r.qid >= 100);
    report[model] = {
      "normal (HR pitanja)": agg(normal),
      "bez dijakritika": agg(plain),
      "HR pitanje → HR materijal": agg(normal.filter((r) => r.lang === "hr")),
      "HR pitanje → EN materijal": agg(normal.filter((r) => r.lang === "en")),
      rows,
    };
  }

  await writeFile("data/results.json", JSON.stringify(report, null, 1));
  for (const split of ["normal (HR pitanja)", "bez dijakritika", "HR pitanje → HR materijal", "HR pitanje → EN materijal"]) {
    console.log(`\n== ${split} ==`);
    console.table(Object.fromEntries(Object.entries(report).map(([m, r]: any) => [m, r[split]])));
  }
  // questions where models disagree, to eyeball
  const ms = Object.keys(report);
  if (ms.length > 1) {
    console.log("\nQuestions where the target chunk landed in the top 10 for only some models:");
    for (const q of questions.filter((x) => x.qid < 100)) {
      const ranks = ms.map((m) => report[m].rows.find((r: any) => r.qid === q.qid).rank);
      const hit = ranks.map((r) => r > 0 && r <= 10);
      if (hit.some(Boolean) && !hit.every(Boolean)) console.log(`  [${q.subject}] ${q.q}\n     ` + ms.map((m, i) => `${m}: #${ranks[i] || ">all"}`).join("  "));
    }
  }
}

main();
