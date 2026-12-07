/**
 * The whole pipeline for one chart:
 *   1. pages were read at upload (PDF text layer, or OCR for scans); blank and repeated pages are marked
 *   2. Sully Text to JSON reads the pages in chunks: page headers and every fact with its page
 *      and quote (each chunk cached by a hash of its text)
 *   3. plain code checks every quote on its page, drops pages about another patient, merges the
 *      same fact across pages, dates and numbers the facts, and flags conflicts and gaps
 *   4. Sully M1 writes the summary for the chosen purpose from the facts only
 *   5. plain-code checks; if a fixable check fails, M1 gets one rewrite with the exact problems
 *   6. the reviewer reads it next to the pages and marks it reviewed. Nothing is sent anywhere.
 *
 * Never runs twice at once for the same chart, and never retries a billable request.
 */
import { requiredFacts, runChecks } from "./checks";
import { rewritableIssues } from "./issues";
import { isDemoMode, PARALLEL_CHUNKS } from "./config";
import { daysBetween } from "./dates";
import { toAppError } from "./errors";
import { buildFacts } from "./facts";
import { chartKey, chunkPages, extractChunk, FACTS_SCHEMA, type Chunk } from "./extract";
import { findFlags } from "./flags";
import { buildLists } from "./lists";
import { demoResults } from "./samples";
import { callWriter, factsMessage, markConflicts, rewriteMessage, summaryRequest, systemPrompt, templateSummary, validateSections, writerFacts } from "./summary";
import { demoCall, SullyError, TEXT_TO_JSON_PATH, type ChatMessage } from "./sully";
import { getChart, updateChart } from "./store";
import type { ApiCall, Chart, ChartFacts, Fact, Flag, Purpose, Section, Summary } from "./types";

const STALE_MS = 10 * 60_000;

/** Marks the summary as running. Returns false if a run is already in progress. */
export async function claimRun(id: string, purpose?: Purpose): Promise<boolean> {
  let claimed = false;
  await updateChart(id, (c) => {
    const running = c.draft.status === "running" && c.draft.startedAt && Date.now() - new Date(c.draft.startedAt).getTime() < STALE_MS;
    if (running) return;
    if (purpose) c.purpose = purpose;
    const cached = c.facts?.key === chartKey(chunkPages(c.pages));
    c.draft = { ...c.draft, status: "running", startedAt: new Date().toISOString(), finishedAt: undefined, error: undefined, progress: cached ? "Writing the summary" : "Reading the pages" };
    claimed = true;
  });
  return claimed;
}

export type RunHooks = {
  /** Called before each billable call. Return false to stop (for example a daily cap). */
  allowCall?: () => Promise<boolean>;
};

export async function runSummary(id: string, hooks: RunHooks = {}): Promise<Chart | undefined> {
  const start = await getChart(id);
  if (!start) return undefined;
  const demo = isDemoMode();
  const recorded = await demoResults(start.sample);
  const calls: ApiCall[] = [];
  let limited = false;
  const allow = async () => {
    if (demo) return false;
    if (!hooks.allowCall) return true;
    const ok = await hooks.allowCall();
    if (!ok) limited = true;
    return ok;
  };

  try {
    // 2. Read the pages, chunk by chunk. Cached chunks cost nothing.
    const chunks = chunkPages(start.pages);
    const cache: Record<string, unknown> = { ...(start.facts?.chunks ?? {}) };
    const todo = chunks.filter((c) => cache[c.key] === undefined);
    let doneCount = chunks.length - todo.length;
    const progress = async () => updateChart(id, (c) => void (c.draft.progress = `Reading the pages: ${doneCount} of ${chunks.length} part${chunks.length === 1 ? "" : "s"} done`));
    if (todo.length) await progress();

    const readOne = async (chunk: Chunk) => {
      const body = { text: chunk.text, schema: FACTS_SCHEMA };
      const rec = recorded?.chunks[chunk.key] ?? recorded?.chunks[chunk.pages.join(",")];
      if (await allow()) {
        try {
          const r = await extractChunk(chunk);
          cache[chunk.key] = r.raw;
          calls.push(r.call);
        } catch (err) {
          if (err instanceof SullyError) calls.push(err.call);
          throw err;
        }
      } else if (rec !== undefined) {
        cache[chunk.key] = rec;
        calls.push(recordedCall(chunk.label, body, rec, TEXT_TO_JSON_PATH, demo));
      } else if (limited) {
        throw limitError();
      } else {
        cache[chunk.key] = { pages: [], facts: [] };
        const call = demoCall(chunk.label, body, { data: {} }, TEXT_TO_JSON_PATH);
        call.note = "Demo mode: no recorded run for these pages, so no facts were pulled out. Add your Sully keys to read them.";
        calls.push(call);
      }
      doneCount++;
      await progress();
    };
    // A few chunks at a time. A failed chunk stops the run; the chunks already read stay cached.
    let failure: unknown;
    for (let i = 0; i < todo.length; i += PARALLEL_CHUNKS) {
      const results = await Promise.allSettled(todo.slice(i, i + PARALLEL_CHUNKS).map(readOne));
      failure = results.find((r) => r.status === "rejected")?.reason;
      if (failure) break;
    }
    if (todo.length) {
      await updateChart(id, (c) => {
        c.facts = { ...(c.facts ?? { facts: [], flags: [], key: "", at: "" }), chunks: { ...cache } };
        c.calls.push(...calls.splice(0));
      });
    }
    if (failure) throw failure;

    // 3. Plain code: pages, facts, merges, flags.
    const fresh = (await getChart(id))!;
    const built = buildFacts(fresh, chunks.map((c) => ({ pages: c.pages, raw: cache[c.key] })));
    const flags = findFlags(built.facts, built.pages, built.injectionPages, fresh.eventDate);
    const facts: ChartFacts = { facts: built.facts, flags, key: chartKey(chunks), chunks: pruneCache(cache, chunks), at: new Date().toISOString() };
    await updateChart(id, (c) => {
      c.pages = built.pages;
      c.facts = facts;
      c.draft.progress = "Writing the summary";
    });

    // 4 and 5. Write, check, rewrite once.
    const chart = (await getChart(id))!;
    const purpose = chart.purpose;
    const required = requiredFacts(facts.facts, purpose);
    const ctx = context(chart);
    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt(purpose) },
      { role: "user", content: factsMessage(writerFacts(facts.facts, flags, required), flags, forWriter(required, facts.facts, flags, purpose), ctx) },
    ];
    const evaluate = (raw: unknown) => {
      const valid = validateSections(raw, facts.facts, flags, purpose);
      const sections = markConflicts(valid.sections, flags);
      const dropped = valid.dropped;
      return { sections, dropped, ...runChecks({ sections, dropped, purpose, ages: ages(chart), span: recordSpan(chart).filter((d): d is string => Boolean(d)) }, facts.facts, flags) };
    };

    let attempt: ReturnType<typeof evaluate>;
    let attempts = 1;
    if (!facts.facts.length) {
      attempt = evaluate({ sections: [] });
    } else if (await allow()) {
      const first = await writeOnce(messages, "Write the summary", calls);
      attempt = evaluate(first.raw);
      const problems = rewritableIssues(attempt.issues);
      if (problems.length && (await allow())) {
        await updateChart(id, (c) => {
          c.draft.progress = `Fixing ${problems.length} problem${problems.length === 1 ? "" : "s"} the checks found`;
          c.calls.push(...calls.splice(0));
        });
        const retry = [...messages, { role: "assistant" as const, content: first.content }, { role: "user" as const, content: rewriteMessage(problems) }];
        const second = await writeOnce(retry, "Rewrite to fix the checks", calls);
        const next = evaluate(second.raw);
        attempts = 2;
        // Keep the rewrite only if it fixed more than it broke and did not drop most of the text.
        const size = (x: ReturnType<typeof evaluate>) => x.sections.filter((s) => s.by !== "code").reduce((n, s) => n + s.sentences.length, 0);
        if (rewritableIssues(next.issues).length <= problems.length && size(next) >= size(attempt) * 0.6) attempt = next;
      }
    } else if (recorded?.summaries[purpose]) {
      attempt = evaluate(recorded.summaries[purpose]);
      calls.push(recordedCall("Write the summary", summaryRequest(messages), recorded.summaries[purpose], undefined, demo));
    } else if (limited) {
      throw limitError();
    } else {
      attempt = evaluate(templateSummary(facts.facts, required, purpose));
      calls.push(demoCall("Write the summary", summaryRequest(messages), { note: "Built from the facts by plain templates in demo mode." }));
    }

    const summary: Summary = { purpose, sections: attempt.sections, dropped: attempt.dropped, checks: attempt.checks, issues: attempt.issues, attempts };
    return await updateChart(id, (c) => {
      c.draft = { status: "done", startedAt: c.draft.startedAt, finishedAt: new Date().toISOString(), result: summary };
      c.approved = undefined;
      c.calls.push(...calls.splice(0));
    });
  } catch (err) {
    return await updateChart(id, (c) => {
      c.draft = { ...c.draft, status: "error", finishedAt: new Date().toISOString(), progress: undefined, error: toAppError(err) };
      c.calls.push(...calls.splice(0));
      if (err instanceof SullyError && !c.calls.some((x) => x.id === err.call.id)) c.calls.push(err.call);
    });
  }
}

async function writeOnce(messages: ChatMessage[], label: string, calls: ApiCall[]) {
  try {
    const r = await callWriter(messages, label);
    calls.push(r.call);
    return r;
  } catch (err) {
    if (err instanceof SullyError) calls.push(err.call);
    throw err;
  }
}

/** Keeps only the chunks this chart still has, so the stored file does not grow with every edit. */
function pruneCache(cache: Record<string, unknown>, chunks: Chunk[]): Record<string, unknown> {
  return Object.fromEntries(chunks.filter((c) => cache[c.key] !== undefined).map((c) => [c.key, cache[c.key]]));
}

/** Required facts that no plain-code list already states: M1 must cover these. */
function forWriter(required: Set<string>, facts: Fact[], flags: Flag[], purpose: Purpose): Set<string> {
  const listed = new Set(buildLists(facts, flags, purpose).flatMap((x) => x.sentences.flatMap((s) => s.facts)));
  return new Set([...required].filter((id) => !listed.has(id)));
}

/** The first and last dates of the usable pages. */
/** First and last page dates. With clinical, a fax cover or records request does not count as a record. */
function recordSpan(chart: Chart, clinical = false): [string | null, string | null] {
  const dated = chart.pages
    .filter((p) => p.status === "ok" && p.header?.date && !(clinical && COVER.test(p.header?.docType ?? "")))
    .map((p) => p.header!.date!)
    .sort();
  return [dated[0] ?? null, dated[dated.length - 1] ?? null];
}

const COVER = /\b(fax|cover|transmittal|records? request|release of information|authorization)\b/i;

function context(chart: Chart) {
  // The records' span is the dates of the pages, not of the facts: a fact can name an earlier
  // event ("neck strain 05/2024") or a later effective date ("full duty from 11/02/2026").
  const [first, last] = recordSpan(chart, true);
  const age = (d: string | undefined | null) => (chart.patient.dob && d ? Math.floor(daysBetween(chart.patient.dob, d) / 365.25) : null);
  return {
    age: age(last),
    ageAtEvent: age(chart.eventDate),
    sex: chart.patient.sex,
    eventDate: chart.eventDate,
    first,
    last,
    pages: chart.pages.length,
    excluded: chart.pages.filter((p) => p.status === "other_patient").length,
  };
}

/** Numbers the summary may state that are not in a fact: ages at the records' dates, and the page count. */
function ages(chart: Chart): number[] {
  // The page count and the length of each gap in care ("105 days") come from the app, not a fact.
  const extra = [chart.pages.length, ...(chart.facts?.flags ?? []).filter((x) => x.kind === "gap").map((x) => Number(x.text.match(/^(\d+) days/)?.[1])).filter(Boolean)];
  if (!chart.patient.dob) return extra;
  const dated = (chart.facts?.facts ?? []).map((f) => f.date).filter((d): d is string => Boolean(d)).sort();
  const at = (d: string) => Math.floor(daysBetween(chart.patient.dob!, d) / 365.25);
  return [...new Set([dated[0], dated[dated.length - 1], chart.eventDate, new Date().toISOString().slice(0, 10)].filter((d): d is string => Boolean(d)).map(at)), ...extra];
}

function recordedCall(label: string, body: unknown, response: unknown, path: string | undefined, demo: boolean): ApiCall {
  const call = demoCall(`${label}${demo ? "" : " (recorded)"}`, body, response, path);
  call.note = demo ? "Demo mode: this request was not sent. The response is a recorded live run." : "Today's live limit is used up, so this is a recorded live run. The request was not sent.";
  return call;
}

function limitError() {
  return new Error("Today's live limit for this demo is used up. Try a sample chart, which replays a recorded run, or come back tomorrow.");
}

/** Re-checks after the reviewer edits the summary (plain code, free). */
export function recheck(chart: Chart, sections: Section[]): Summary {
  const prev = chart.draft.result!;
  const facts = chart.facts?.facts ?? [];
  const flags: Flag[] = chart.facts?.flags ?? [];
  return { ...prev, sections, ...runChecks({ sections, dropped: prev.dropped, purpose: prev.purpose, ages: ages(chart), span: recordSpan(chart).filter((d): d is string => Boolean(d)) }, facts, flags) };
}

