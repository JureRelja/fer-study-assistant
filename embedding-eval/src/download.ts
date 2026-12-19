// Downloads a sample of public PDF materials for the eval subjects.
import { mkdir, writeFile, stat } from "node:fs/promises";
import path from "node:path";

const BASE = "https://www.fer.unizg.hr";
export const SUBJECTS = [
  "sis", "ssp", "nmdos", // signals
  "uuui", "struce1", // AI / ML
  "oop", "pjg", "puh", // programming
  "okosl", "nkosl", // Linux
  "matan1", "opm", // math
  "racfor", "fds", // forensics
];
const MAX_PDFS = Number(process.env.MAX_PDFS ?? 20);
const MAX_BYTES = 15e6;
const OUT = "data/pdfs";

type RepoFile = { path: string; name: string; size: number; folder: string };

function extractRepoFiles(html: string): RepoFile[] {
  const out: RepoFile[] = [];
  const re = /quiltRepositoryBrowser\("[^"]+",\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    // find the end of the JSON object by bracket matching
    const s = html.slice(m.index + m[0].length);
    let depth = 0, inStr = false, esc = false, i = 0;
    for (; i < s.length; i++) {
      const c = s[i];
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) { i++; break; }
    }
    try {
      const walk = (n: any, folder: string) => {
        if (n.type === "file" && String(n.path ?? "").startsWith("/_download")) {
          out.push({ path: n.path, name: n.name, size: Number(n.size) || 0, folder });
        }
        for (const c of n.items ?? []) walk(c, n.type === "folder" && n.name !== "_" ? `${folder}/${n.name}` : folder);
      };
      walk(JSON.parse(s.slice(0, i)), "");
    } catch { /* ignore malformed */ }
  }
  return out;
}

async function retry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

async function get(url: string) {
  const r = await retry(() => fetch(BASE + url, { headers: { "User-Agent": "fer-embedding-eval (personal research)" } }));
  return { ok: r.ok && !r.url.includes("/login"), text: await r.text() };
}

async function subjectFiles(code: string): Promise<RepoFile[]> {
  const home = await get(`/predmet/${code}`);
  const subs = new Set([...home.text.matchAll(new RegExp(`href="(/predmet/${code}/[^"?#]+)"`, "g"))].map((x) => x[1]));
  subs.add(`/predmet/${code}/materijali`);
  const files = new Map<string, RepoFile>();
  for (const f of extractRepoFiles(home.text)) files.set(f.path, f);
  for (const sp of subs) {
    const p = await get(sp);
    if (!p.ok) continue;
    const section = sp.split("/").slice(3).join("/");
    for (const f of extractRepoFiles(p.text)) files.set(f.path, { ...f, folder: `${section}${f.folder}` });
  }
  return [...files.values()];
}

async function main() {
  const manifest: any[] = [];
  for (const code of SUBJECTS) {
    const all = (await subjectFiles(code)).filter((f) => /\.pdf$/i.test(f.path) && f.size > 0 && f.size < MAX_BYTES);
    // spread the picks across the list instead of taking the first N
    const step = Math.max(1, all.length / MAX_PDFS);
    const picked = Array.from({ length: Math.min(MAX_PDFS, all.length) }, (_, i) => all[Math.floor(i * step)]);
    await mkdir(path.join(OUT, code), { recursive: true });
    let n = 0;
    for (const f of picked) {
      const local = path.join(OUT, code, path.basename(f.path).replace(/[^\w.\-]+/g, "_"));
      try { await stat(local); } catch {
        try {
          const buf = await retry(async () => {
            const r = await fetch(BASE + encodeURI(f.path));
            if (!r.ok || !(r.headers.get("content-type") ?? "").includes("pdf")) return null;
            return Buffer.from(await r.arrayBuffer());
          });
          if (!buf) continue;
          await writeFile(local, buf);
        } catch (e) { console.warn(`  skip ${f.path}: ${e}`); continue; }
      }
      manifest.push({ subject: code, title: f.name, folder: f.folder, url: BASE + encodeURI(f.path), local });
      n++;
    }
    console.log(`${code}: ${all.length} pdfs available, downloaded ${n}`);
  }
  await writeFile("data/manifest.json", JSON.stringify(manifest, null, 1));
}

main();
