// Extracts text per page and builds chunks (~1 slide/page, short pages merged up to ~2400 chars).
import { readFile, writeFile } from "node:fs/promises";
import { extractText, getDocumentProxy } from "unpdf";

const TARGET = 2400; // chars, roughly 600-800 tokens
const MIN_PAGE = 60; // pages with less text are skipped (title slides, images)

export type Chunk = {
  id: string; subject: string; title: string; folder: string; url: string;
  pageFrom: number; pageTo: number; text: string;
};

// LaTeX PDFs often extract Croatian letters as a separate accent + base letter ("ˇc", "´c").
const DIACRITICS: [RegExp, string][] = [
  [/ˇ\s?c/g, "č"], [/ˇ\s?C/g, "Č"], [/ˇ\s?s/g, "š"], [/ˇ\s?S/g, "Š"], [/ˇ\s?z/g, "ž"], [/ˇ\s?Z/g, "Ž"],
  [/´\s?c/g, "ć"], [/´\s?C/g, "Ć"],
];
// one font family maps š/č/ž to ²/£/º; only fix it when that font's tell-tale "£" is present
const fixOddFont = (s: string) => (s.includes("£") ? s.replace(/²/g, "š").replace(/£/g, "č").replace(/º/g, "ž") : s);
const normalize = (s: string) => DIACRITICS.reduce((t, [re, r]) => t.replace(re, r), fixOddFont(s));
const clean = (s: string) => normalize(s.replace(/\u0000/g, "")).replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
// skip pages that are mostly numbers (e.g. JMBAG lists = personal data)
const mostlyNumbers = (s: string) => (s.match(/\p{L}/gu)?.length ?? 0) / Math.max(1, s.replace(/\s/g, "").length) < 0.35;

async function main() {
  const manifest = JSON.parse(await readFile("data/manifest.json", "utf8"));
  const chunks: Chunk[] = [];
  let failed = 0, pages = 0;
  for (const doc of manifest) {
    let texts: string[];
    try {
      const pdf = await getDocumentProxy(new Uint8Array(await readFile(doc.local)));
      texts = (await extractText(pdf, { mergePages: false })).text as string[];
    } catch { failed++; continue; }
    pages += texts.length;
    let buf = "", from = 0;
    const flush = (to: number) => {
      if (buf.length >= MIN_PAGE) {
        chunks.push({ id: `${doc.url}#p${from}`, subject: doc.subject, title: doc.title, folder: doc.folder,
          url: doc.url, pageFrom: from, pageTo: to, text: buf.slice(0, 6000) });
      }
      buf = "";
    };
    texts.forEach((raw, i) => {
      const t = clean(raw);
      if (t.length < MIN_PAGE || mostlyNumbers(t)) return;
      if (buf && buf.length + t.length > TARGET) flush(i);
      if (!buf) from = i + 1;
      buf += (buf ? "\n\n" : "") + t;
      if (buf.length >= TARGET) flush(i + 1);
    });
    flush(texts.length);
  }
  await writeFile("data/chunks.json", JSON.stringify(chunks));
  const by: Record<string, number> = {};
  for (const c of chunks) by[c.subject] = (by[c.subject] ?? 0) + 1;
  const chars = chunks.reduce((a, c) => a + c.text.length, 0);
  console.log({ docs: manifest.length, failed, pages, chunks: chunks.length, approxTokens: Math.round(chars / 3.5), by });
}

main();
