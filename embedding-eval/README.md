# Embedding eval: Croatian questions over FER materials

Test run 2026-11-29.

## Setup
- **Corpus:** 14 public subjects, 280 PDFs, 1,956 chunks (~1.2M tokens).
  - The subjects deliberately overlap in topic so that picking the subject is hard: `sis`/`ssp`/`nmdos`, `uuui`/`struce1`, `oop`/`pjg`/`puh`, `okosl`/`nkosl`, `matan1`/`opm`, `racfor`/`fds`.
- **Questions:** 63 paraphrased, student-style questions in Croatian, each written from a random chunk.
  - 8 of them target English materials (`uuui`, `puh`).
  - The same 63 are repeated without diacritics and in lower case.
- **Models:** all at 1024 dims, using the query/document distinction each model supports.
  - Voyage uses `input_type`.
  - Gemini Embedding 2 uses the prefixes `task: search result | query:` and `title: … | text:`.
- **Relevant set:** the target chunk plus near-duplicates, i.e. the same slide in another year's PDF (5-word shingle Jaccard ≥ 0.5).
- **Subject routing:** take the top 50 chunks and rank subjects by the sum of their 3 best similarities.

## Results (normal Croatian questions, n=63)

| model | subject@1 | subject@3 | chunk@1 | chunk@5 | chunk@10 | MRR |
|---|---|---|---|---|---|---|
| gemini-embedding-2 | 0.952 | 0.984 | **0.730** | 0.921 | 0.968 | **0.809** |
| voyage-4 | 0.952 | 0.984 | 0.587 | **0.968** | **1.000** | 0.750 |
| voyage-4-large | **0.984** | 0.984 | 0.651 | 0.952 | 0.984 | 0.779 |

Questions without diacritics give practically the same numbers for every model.

Croatian questions over English materials (n=8, too few to draw conclusions):

| model | chunk@10 | MRR |
|---|---|---|
| gemini-embedding-2 | 0.875 | 0.49 |
| voyage-4 | 1.0 | 0.60 |
| voyage-4-large | 1.0 | 0.68 |

One question is 1.6 percentage points, so the differences between the models are within noise.
See `data/results.json` for every row.

## For the real flow (show up to 5 subjects, then search inside the chosen one)

- **Correct subject among the top 5:** 98.4% for every model, with or without diacritics.
  - The only miss is "koliko izostanaka je dozvoljeno" ("how many absences are allowed"). That question is ambiguous without a subject name.
- **Search inside the chosen subject** (`src/eval-in-subject.ts`):

| model | chunk@1 | chunk@3 | chunk@5 | chunk@10 | MRR |
|---|---|---|---|---|---|
| gemini-embedding-2 | **75%** | 89% | 92% | 97% | **0.82** |
| voyage-4 | 60% | **95%** | **98%** | **100%** | 0.76 |
| voyage-4-large | 67% | 92% | 95% | 98% | 0.79 |

## Decision (2026-11-29)
The default is **`voyage-4`** at 1024 dims, with `input_type` query/document.
- Subject routing is equal across the models.
- Inside the chosen subject, voyage-4 has the best recall at 5 and 10 chunks, which is what the LLM gets as context.
- A reranker is optional and can be added later if answer quality needs it.

## Pipeline notes
- Text from LaTeX PDFs breaks Croatian letters (`ˇc` → č, `´c` → ć, and `²/£/º` in one font family). `chunk.ts` normalizes them.
- Some public PDFs contain lists of student IDs (JMBAG), which are personal data. Chunks that are mostly numbers are dropped.

## Run
```
npm i
npx tsx src/download.ts                    # sample PDFs (public, no login)
npx tsx src/chunk.ts                       # text + chunks
npx tsx --env-file=.env src/embed.ts voyage-4 gemini-embedding-2   # cached + resumable
npx tsx src/eval.ts
```
`.env` needs `VOYAGE_API_KEY` and `GEMINI_API_KEY`.
