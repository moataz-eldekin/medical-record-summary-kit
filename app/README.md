# Medical Record Summaries app

The Next.js app for the [Medical Record Summary Kit](../README.md).

## Setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000. Without a Sully key the app runs in **demo mode**: the 8 sample charts replay a recorded live run, and no Sully request is sent. OCR still runs, locally.

| Variable | What it does |
|---|---|
| `SULLY_ACCOUNT_ID`, `SULLY_API_KEY` | Your Sully API credentials from [dashboard.api.sully.ai](https://dashboard.api.sully.ai). Leave the key empty for demo mode. |
| `SULLY_API_BASE_URL` | `https://api.sully.ai` |
| `SESSION_SECRET` | Signs the session cookie. Use `openssl rand -hex 32`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin account created on first run. |

The summary sections, the required facts per purpose, the gap length, the dose window and the findings that must not change between documents (tumor grade, receptor status) are in [`config/summary-rules.json`](config/summary-rules.json). The organization name printed on the summary is in [`config/clinic.json`](config/clinic.json). Both are written for this kit; have a clinician and your records team review them.

## Logins

| Role | Default login | Can do |
|---|---|---|
| Admin | `admin@example.com` / `change-me` | Manage reviewer accounts, view every chart (read only) |
| Reviewer | `dr.rivera@example.com` / `change-me` | Add charts, run summaries, edit them, mark them reviewed, print them |

Change both passwords before anyone else can reach the app.

## Where things are

| Path | What it is |
|---|---|
| `lib/pages.ts` | Step 1: PDF text layer, OCR for scans (tesseract.js), TIFF and image pages, pasted text, blank and repeated pages |
| `lib/extract.ts` | Step 2: the Text to JSON schema (page headers and facts, each with its page and exact words) and the chunks of pages |
| `lib/facts.ts` | Step 3: quotes checked on their page, pages about another patient, text addressed to an AI, merged facts, month-only dates, denied history |
| `lib/flags.ts` | Step 3: conflicts (doses, stopped medicines, allergies, left and right, tumor grade and receptors, restrictions, denied history), gaps in care, undated facts |
| `lib/lists.ts` | Step 4: the list sections built by plain code (diagnoses, medicines, allergies, results, procedures and medicine changes, work status, points to check) |
| `lib/summary.ts` | Step 4: the M1 prompt, the facts message, the request and the sentence validation |
| `lib/checks.ts` | Step 5: the plain-code checks (cited, coverage, numbers, dates, sides, negatives, medicines, conflicts, added conclusions, sources, quotes, flags) |
| `lib/pipeline.ts` | The run: read pages, build facts and flags, write, check, one rewrite, save |
| `lib/samples.ts` | The sample charts and demo mode |
| `config/summary-rules.json` | Purposes, sections, required facts, gap days, dose window, stable findings |
| `app/(staff)/charts/[id]` | Review screen; `app/(print)/summary/[id]` is the printable summary with the timeline |
| `test-data/charts/` | 8 synthetic charts (pages, one or two scanned pages each) with the facts, excluded pages, conflicts and gaps each must produce, and what the summary must and must not say |
| `scripts/make-scans.mjs` | Renders each chart's scanned pages to PNG (`node scripts/make-scans.mjs`) |
| `scripts/eval.py` | The live eval (needs keys and a running app) |
| `docs-sully/` | The Sully docs pages this app was built from |

## Eval

```bash
npm run dev                      # in one terminal, with your keys in .env.local
python3 scripts/eval.py          # all 8 charts; --only 01,05 for some; --record-demo to save demo runs
```

It needs Python 3 with `certifi` (`pip install certifi`). Results go to `eval/RESULTS.md`.
