# Notes for coding agents

- Read `../README.md` and `README.md` first. The Sully docs this app follows are in `docs-sully/`.
- Every Sully request is billable. Never retry one automatically. Text to JSON results are cached per chunk of pages, by the hash of the schema and the chunk's text (`lib/extract.ts`, `lib/pipeline.ts`).
- Keep each Text to JSON chunk small (`CHUNK_CHARS` in `lib/config.ts`). A long chunk with many facts runs past the gateway's time limit (a 524 after about 125 seconds).
- M1 only ever sees the numbered facts, never the pages. Keep it that way: it is what keeps text hidden in a record away from the model.
- Pages about another patient, repeated pages and text addressed to an AI are handled in plain code (`lib/facts.ts`, `lib/pages.ts`). Never let the model decide which pages belong to the patient.
- Conflicts, gaps and the list sections (diagnoses, medicines, results, procedures, work status, points to check) are plain code (`lib/flags.ts`, `lib/lists.ts`). M1 writes only the short narrative sections. The app never picks a side in a conflict.
- OCR runs locally with tesseract.js (`lib/pages.ts`). Page images never leave the server.
- `.env.local` and `data/` hold keys, accounts and charts. Never commit them.
- In development, Next.js may keep running old lib code inside `after()`. Restart the dev server after editing `lib/` before re-testing a run.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
