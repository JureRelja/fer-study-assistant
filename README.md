# FER subject materials — access analysis

Research done 2026-11-01. Goal: download course materials from fer.unizg.hr to feed into a vector DB.

## TL;DR

- **No API.** FER runs its own CMS (Quilt). No public REST API, no existing GitHub tooling found.
- **It is scraping, but easy scraping.** Every page with materials embeds its full file tree as JSON,
  so there is no fragile HTML parsing — extract the JSON, then download the files directly.
- **One normal FER login unlocks ~58% of all subjects** (409 / 702). Anonymous access gets only 60.

| | Anonymous | Logged in (Jure's account) |
|---|---|---|
| Subjects with downloadable files | 60 | **409** |
| Files | 4,164 | **15,005** |
| Total size | ~21 GB | **~64 GB** (lower bound) |

Of the 702 subjects:

- 409 have files you can download.
- 259 have an empty `/materijali` page (old curricula, thesis placeholders, etc.).
- 34 are still locked even when logged in, most likely enrolled students only. Two more (`ar1e`, `ozsu`) have files plus a locked section.

## Files here

- `subjects.csv`: the 443 subjects that have materials or locked materials, sorted by file count. Columns:
  - `code` and `title`.
  - `files` and `size_mb`.
  - `access`:
    - `public`: no login needed.
    - `login`: any FER login works.
    - `enrolled-only (locked for this account)`: locked even with this login.
  - `sections`: which subpages hold files, with counts.
  - `has_locked_sections` and `url`.
- `all_subject_codes.txt`: all 702 subject codes found by crawling `/studiji/**`.
- `scripts/crawl_subjects.py`: collects the subject codes.
- `scripts/scan_anonymous.py`: anonymous scan (files per subject plus a test download).
- `scripts/probe_access.py`: checks each subpage's status (public, 404 or login redirect).

Python's SSL certificates aren't set up on this Mac, so the scripts call `curl` through subprocess.

## How the site works

### Subject discovery
`/studiji/**` program pages link to `/predmet/<code>`. A 4-level crawl that skips `upisi` pages finds 702 codes.
That list covers all programmes and electives, including inactive ones.

### Subject structure
- `/predmet/<code>` is the subject home page.
- The materials are mostly at **`/predmet/<code>/materijali`**.
- Some subjects use other sections instead, e.g. `predavanja`, `auditorne_vjezbe`, `laboratorijske_vjezbe`,
  `ispiti`, `zadaci_za_vjezbu`, or group folders like `materijali/grupa1`. The `sections` column in the CSV shows which.
- **Pages you can't access are left out of the menu.** To find every section, crawl the nav links
  *and* always try `/materijali` directly.

### The embedded file tree (the key trick)
Each repository portlet renders an inline script:

```js
quiltRepositoryBrowser("rep_125496", {"name":"_","type":"folder","items":[
  {"id":"253631","name":"Uvodno predavanje",
   "path":"/_download/repository/00-UvodnoPredavanje[2].pdf",
   "type":"file","size":"358579","visible":"t",
   "time_posted":"1772446681","lastedit_time":"1772627412",
   "public_name":"Boris Milašinović","description":"", ...},
  {"type":"folder","name":"...","items":[ ... ]}   // nested folders
]}, { ...options, "allowZipDownload": true });
```

To extract it, match the regex `quiltRepositoryBrowser\("[^"]+",\s*`, then call `json.JSONDecoder().raw_decode()` on the text that follows.
Walk `items` recursively. Each file has:
- a display name, folder path, size and author
- timestamps (`lastedit_time` is useful for incremental sync)

Some files are linked directly in page content instead. To catch those, also collect `href="/_download/repository/..."`.

### Downloading
`GET https://www.fer.unizg.hr/_download/repository/<file>`. URL-encode the path, because names contain spaces and `[ ]`.
Public files need no cookies. Login-only files work with the session cookie and return the real file, not a login page.

### Telling access levels apart
- `200` with content means accessible.
- A redirect to `/login/?secerror=1&frompage=...` means the page **exists but is locked**.
- `404` means the page doesn't exist.

A `/materijali` page that redirects to login even when logged in is probably restricted to enrolled students (34 subjects).

### Auth
Log in through the normal FER login. The logged-in scan ran inside Chrome with `fetch()`, using the browser session cookie.
For a standalone script, export the session cookie from the browser and send it with requests. Watch for redirects to
`/login/` as a sign the session has expired.

## Biggest subjects (logged in)

| code | subject | files | size |
|---|---|---|---|
| sis | Signali i sustavi | 1033 | 14.9 GB |
| fiz | Fizika | 725 | 6.7 GB |
| ineu | Izvori napajanja elektroničkih uređaja | 386 | 0.2 GB |
| dos | Digitalna obradba signala | 382 | 0.2 GB |
| uuui | Uvod u umjetnu inteligenciju | 352 | 0.3 GB |
| oop | Objektno orijentirano programiranje | 329 | 0.6 GB |
| vis | Vjerojatnost i statistika | 267 | 0.2 GB |
| osnele_a | Osnove elektrotehnike | 235 | 7.8 GB |
| bazpod | Baze podataka | 222 | 0.2 GB |

The full list with titles is in `subjects.csv`. A few subjects (`sis`, `fiz`, `osnele_a`, `mli`) are dominated
by videos and archives, so filter by extension (pdf/pptx/docx) before downloading everything.

## Decisions for the RAG study assistant
- **Language:** TypeScript.
- **Storage:** Postgres + pgvector. One DB holds the chunks, the vectors, the subject metadata and the sessions (messages store the full API content blocks as `jsonb`, append-only).
- **Embeddings:** `voyage-4`, 1024 dims, `input_type` query/document. See `embedding-eval/README.md` for the test.
- **Flow:**
  1. Show up to 5 subjects. Routing ranks subjects by the sum of their top-3 chunk similarities among the top 50 results.
  2. The user picks a subject.
  3. Retrieval runs only inside that subject, top 5–10 chunks.
  4. The LLM answers from those chunks.
- **Text normalization before embedding:** fix the LaTeX diacritics (`ˇc` → č, `´c` → ć) and drop number-only pages (they contain JMBAG lists).

## Plan for the downloader (not built yet)
1. Get the subject list: `subjects.csv`, filtered to `access != enrolled-only`.
2. For each subject, fetch the home page, its nav subpages and `/materijali`, then extract the embedded JSON.
3. Download only pdf/pptx/docx (and maybe txt/md/code). Skip a file if its `lastedit_time` hasn't changed.
4. Write `metadata.jsonl` with subject, section, folder path, title, author, posted and edited dates, and the local path.
5. Keep to 4–6 parallel requests at most. The materials are copyrighted course content, so keep them for personal use.
