"use client";

import { Check, ChevronLeft, ChevronRight, ExternalLink, FileText, Image as ImageIcon, LoaderCircle, PenLine, Play, RotateCcw, Trash2, TriangleAlert, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Badge, DemoBadge } from "@/components/ui/Badge";
import { Button, buttonClass } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Select } from "@/components/ui/Field";
import { api, asAppError, postJson } from "@/lib/client";
import { chartStatus, formatDate, formatDay, STATUS_LABELS } from "@/lib/format";
import { findQuote } from "@/lib/quote";
import type { AppError, Chart, Fact, Flag, Issue, Page, Purpose } from "@/lib/types";
import { ApiCallsPanel } from "./ApiCallsPanel";

type ChartResponse = { chart: Chart };
const TEXT_TO_JSON_PRICE = 0.05;

export type PurposeOption = { key: Purpose; label: string; sections: Array<{ key: string; title: string }> };

const TYPE_LABELS: Record<Fact["type"], string> = {
  encounter: "Visit",
  diagnosis: "Diagnosis",
  symptom: "Symptom",
  exam: "Exam",
  lab: "Lab",
  imaging: "Imaging",
  procedure: "Procedure",
  medication: "Medicine",
  allergy: "Allergy",
  vital: "Vital",
  function: "Function",
  plan: "Plan",
  other: "Other",
};
const FLAG_LABELS: Record<Flag["kind"], string> = {
  other_patient: "Another patient",
  duplicate: "Duplicate page",
  conflict: "Conflict",
  gap: "Gap in care",
  undated: "No date",
  injection: "Ignored text",
  low_ocr: "Low OCR confidence",
  quote: "Quote not found",
};

/** One chart for the reviewer. `readOnly` (the admin, or a former reviewer's chart) shows results without changing anything. */
export function ChartView({ initialChart, readOnly, formerProvider, purposes, chunkCount }: { initialChart: Chart; readOnly: boolean; formerProvider: boolean; purposes: PurposeOption[]; chunkCount: number }) {
  const router = useRouter();
  const [chart, setChart] = useState(initialChart);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<"summary" | "timeline">("summary");
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [ack, setAck] = useState(false);
  const [purpose, setPurpose] = useState<Purpose>(initialChart.purpose);

  const running = chart.draft.status === "running";
  const draft = chart.draft.result;
  const status = chartStatus(chart);
  const facts = useMemo(() => chart.facts?.facts ?? [], [chart.facts]);
  const flags = chart.facts?.flags ?? [];
  const factById = useMemo(() => new Map(facts.map((f) => [f.id, f])), [facts]);
  const problems = draft ? draft.issues.filter((i) => i.check !== "cited") : [];
  const sectionTitles = Object.fromEntries((purposes.find((p) => p.key === (draft?.purpose ?? purpose))?.sections ?? []).map((s) => [s.key, s.title]));
  const cached = Boolean(chart.facts?.key) && chart.facts!.facts.length > 0;

  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      try {
        setChart((await api<ChartResponse>(`/api/charts/${chart.id}`)).chart);
      } catch {
        // keep the last known state
      }
    }, 2000);
    return () => clearInterval(t);
  }, [running, chart.id]);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(asAppError(err));
    } finally {
      setBusy(false);
    }
  }

  const pick = (id: string, at?: number) => {
    setSelected(id);
    const f = factById.get(id);
    if (f) setPage(at ?? f.cites[0].page);
  };
  const openPage = (n: number) => {
    setSelected(null);
    setPage(n);
  };
  const run = () =>
    act(async () => {
      setEditing(false);
      setChart((await postJson<ChartResponse>(`/api/charts/${chart.id}/summarize`, { purpose })).chart);
    });
  const saveEdits = () =>
    act(async () => {
      const body = { edits: Object.entries(edits).map(([id, text]) => ({ id, text })), remove: [...removed] };
      setChart((await api<ChartResponse>(`/api/charts/${chart.id}/summary`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).chart);
      setEditing(false);
      setEdits({});
      setRemoved(new Set());
      setAck(false);
    });
  const approve = () => act(async () => setChart((await postJson<ChartResponse>(`/api/charts/${chart.id}/approve`, { acknowledge: ack })).chart));
  const unapprove = () => act(async () => setChart((await api<ChartResponse>(`/api/charts/${chart.id}/approve`, { method: "DELETE" })).chart));
  const remove = () =>
    act(async () => {
      if (!window.confirm("Delete this chart and its summary? This cannot be undone.")) return;
      await api(`/api/charts/${chart.id}`, { method: "DELETE" });
      router.push("/");
      router.refresh();
    });

  const firstName = chart.patient.name.split(" ")[0];
  const calls = chart.calls.filter((c) => !c.demo);
  const okCalls = calls.filter((c) => c.ok);
  const tokens = calls.reduce((n, c) => n + (c.usage ? c.usage.promptTokens + c.usage.completionTokens : 0), 0);
  const spent =
    okCalls.filter((c) => c.path.includes("text-to-json")).length * TEXT_TO_JSON_PRICE +
    okCalls.reduce((n, c) => n + (c.usage ? (c.usage.promptTokens * 1.5 + c.usage.completionTokens * 4.6) / 1_000_000 : 0), 0);
  const issuesFor = (sentenceId: string) => (draft?.issues ?? []).filter((i) => i.sentenceId === sentenceId);
  const excluded = chart.pages.filter((p) => p.status !== "ok").length;
  const purposeChanged = draft ? purpose !== draft.purpose : false;

  return (
    <div className="flex flex-col">
      <section className="mx-auto flex w-full max-w-[1320px] flex-col gap-5 px-6 pt-10 pb-10">
        <p className="text-[14px] text-graphite">
          {chart.title} · {chart.sourceName}
        </p>
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <h1 className="font-serif text-[40px] leading-[1.1] tracking-[-0.03em] md:text-[48px]">
            {firstName}&apos;s <span className="text-sky">records</span>
          </h1>
          <div className="flex flex-wrap gap-2">
            {draft ? (
              <Link href={`/summary/${chart.id}`} target="_blank" className={buttonClass(chart.approved ? "primary" : "secondary", "sm")}>
                <ExternalLink aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                {chart.approved ? "Summary and PDF" : "Preview summary"}
              </Link>
            ) : null}
            {readOnly ? null : (
              <Button variant="secondary" size="sm" onClick={remove} disabled={busy || running}>
                <Trash2 aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                Delete
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="outline">{STATUS_LABELS[status]}</Badge>
          <Badge tone="outline">{chart.pages.length} pages</Badge>
          {chart.pages.some((p) => p.source === "ocr") ? <Badge tone="outline">{chart.pages.filter((p) => p.source === "ocr").length} read by OCR</Badge> : null}
          {chart.patient.dob ? <Badge tone="outline">Born {formatDay(chart.patient.dob)}</Badge> : null}
          {chart.eventDate ? <Badge tone="outline">Event {formatDay(chart.eventDate)}</Badge> : null}
          <Badge tone="outline">Reviewer: {chart.provider.name}</Badge>
          {formerProvider ? <Badge>Former reviewer</Badge> : null}
          {readOnly ? <Badge tone="outline">Read only</Badge> : null}
          {chart.demo ? <DemoBadge /> : null}
        </div>
      </section>

      <section className="bg-cream">
        <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-6 py-10">
          {!readOnly ? (
            <div className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6 lg:flex-row lg:items-end">
              <label className="flex flex-1 flex-col gap-1.5 text-[14px] font-medium">
                Summary for
                <Select value={purpose} onChange={(e) => setPurpose(e.target.value as Purpose)} disabled={running}>
                  {purposes.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </Select>
                <span className="text-[12px] font-normal text-graphite">Sections: {purposes.find((p) => p.key === purpose)?.sections.map((s) => s.title).join(", ")}.</span>
              </label>
              <div className="flex flex-col gap-1 lg:items-end">
                <Button onClick={run} disabled={busy || running}>
                  {draft ? <RotateCcw aria-hidden className="h-4 w-4" strokeWidth={1.5} /> : <Play aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                  {draft ? (purposeChanged ? "Write it for this reader" : "Write again") : "Read the pages and summarize"}
                </Button>
                <span className="text-[12px] text-graphite">
                  {chart.demo
                    ? "Demo mode: nothing is sent."
                    : cached
                      ? "Pages already read: only the summary is paid, about $0.05 (M1)."
                      : `About $${(chunkCount * TEXT_TO_JSON_PRICE + 0.05).toFixed(2)}: ${chunkCount} Text to JSON request${chunkCount === 1 ? "" : "s"} for ${chart.pages.length - excluded} pages, plus the summary (M1).`}
                </span>
              </div>
            </div>
          ) : null}

          {running ? (
            <div role="status" className="flex items-center gap-3 rounded-[16px] border border-fog bg-paper p-6">
              <LoaderCircle aria-hidden className="h-5 w-5 animate-spin" strokeWidth={1.5} />
              <div className="flex flex-col">
                <span className="font-medium">{chart.draft.progress ?? "Working"}...</span>
                <span className="text-[14px] text-graphite">Text to JSON reads the pages in parts; plain code checks every quote on its page, merges copies, and flags conflicts and gaps; Sully M1 writes the summary from the facts. Usually 20 to 90 seconds.</span>
              </div>
            </div>
          ) : null}
          {chart.draft.status === "error" && chart.draft.error ? <ErrorNotice error={chart.draft.error} /> : null}
          {error ? <ErrorNotice error={error} /> : null}

          {flags.length ? <FlagsCard flags={flags} factById={factById} onPage={openPage} onPick={pick} selected={selected} /> : null}
          {draft ? <ChecksCard chart={chart} problems={problems} /> : null}

          <div className="grid items-start gap-6 lg:grid-cols-[1.1fr_1fr]">
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-6 rounded-[16px] border border-fog bg-paper p-6 md:p-8">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div role="tablist" aria-label="View" className="flex w-fit gap-1 rounded-[24px] border border-fog p-1">
                    {(["summary", "timeline"] as const).map((t) => (
                      <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-full px-4 py-1.5 text-[14px] ${tab === t ? "bg-ink font-medium text-paper" : "hover:bg-cream"}`}>
                        {t === "summary" ? "Summary" : `Timeline · ${facts.length} facts`}
                      </button>
                    ))}
                  </div>
                  {tab === "summary" && draft && !readOnly && !running ? (
                    editing ? (
                      <div className="flex gap-2">
                        <Button size="sm" onClick={saveEdits} disabled={busy}>
                          <Check aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                          Save and re-check
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => (setEditing(false), setEdits({}), setRemoved(new Set()))}>
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                        <PenLine aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                        Edit
                      </Button>
                    )
                  ) : null}
                </div>

                {tab === "timeline" ? (
                  <Timeline facts={facts} selected={selected} onPick={pick} eventDate={chart.eventDate} />
                ) : !draft ? (
                  <p className="text-graphite">{running ? "Working." : "Read the pages first. The summary is written from the facts only, and every sentence cites its pages."}</p>
                ) : (
                  <>
                    {draft.sections.every((s) => !s.sentences.length) ? (
                      <p className="rounded-[16px] border border-ink p-4 text-[15px]">
                        {chart.demo ? "Demo mode only replays the sample charts. Add your Sully keys to .env.local to read your own." : "No facts were found, so there is nothing to summarize. Check the pages."}
                      </p>
                    ) : null}
                    {draft.sections
                      .filter((s) => s.sentences.length)
                      .map((s) => (
                        <section key={s.key} className="flex flex-col gap-2 border-t border-fog pt-4 first:border-0 first:pt-0">
                          <h3 className="flex items-baseline justify-between gap-3 text-[14px] font-semibold tracking-[0.02em] uppercase">
                            {sectionTitles[s.key] ?? s.key}
                            <span className="text-[11px] font-normal tracking-normal text-graphite normal-case">{s.by === "code" ? "Listed by plain code from the facts" : "Written by Sully M1"}</span>
                          </h3>
                          <ul className="flex flex-col gap-2">
                            {s.sentences.map((x) => {
                              const own = issuesFor(x.id);
                              const gone = removed.has(x.id);
                              const pages = [...new Set(x.facts.flatMap((id) => factById.get(id)?.cites.map((c) => c.page) ?? []))].sort((a, b) => a - b);
                              return (
                                <li key={x.id} className={`flex gap-2 text-[16px] leading-relaxed ${gone ? "opacity-40" : ""}`}>
                                  <span aria-hidden className="mt-[12px] h-1 w-1 shrink-0 rounded-full bg-graphite" />
                                  <div className="flex flex-1 flex-col gap-1">
                                    {editing ? (
                                      <div className="flex items-start gap-2">
                                        <textarea
                                          aria-label={`Edit sentence ${x.id}`}
                                          className="min-h-[44px] w-full rounded-[4px] border border-fog p-2 text-[15px] focus:border-ink focus:outline-none"
                                          value={edits[x.id] ?? x.text}
                                          disabled={gone}
                                          onChange={(e) => setEdits({ ...edits, [x.id]: e.target.value })}
                                        />
                                        <button
                                          type="button"
                                          className="rounded-full p-2 hover:bg-cream"
                                          aria-label={gone ? "Keep sentence" : "Remove sentence"}
                                          onClick={() => {
                                            const next = new Set(removed);
                                            if (gone) next.delete(x.id);
                                            else next.add(x.id);
                                            setRemoved(next);
                                          }}
                                        >
                                          {gone ? <Undo2 aria-hidden className="h-4 w-4" strokeWidth={1.5} /> : <X aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                                        </button>
                                      </div>
                                    ) : (
                                      <span>
                                        {x.text} <span className="text-[13px] text-graphite">({pages.length === 1 ? "p." : "pp."} {pages.join(", ")})</span>{" "}
                                        {own.length ? <TriangleAlert aria-label={own.map((i) => i.text).join(" ")} className="inline h-4 w-4 align-[-2px]" strokeWidth={1.5} /> : null}
                                        {x.edited ? (
                                          <Badge tone="fog" className="ml-1 align-baseline">
                                            Edited
                                          </Badge>
                                        ) : null}
                                      </span>
                                    )}
                                    <span className="flex flex-wrap gap-1">
                                      {x.facts.map((id) => (
                                        <FactChip key={id} fact={factById.get(id)} id={id} active={selected === id} onClick={() => pick(id)} />
                                      ))}
                                    </span>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </section>
                      ))}
                    {draft.dropped.length ? (
                      <details className="rounded-[16px] bg-cream p-4 text-[14px]">
                        <summary className="cursor-pointer font-medium">
                          {draft.dropped.length} {draft.dropped.length === 1 ? "sentence" : "sentences"} removed: not tied to any fact
                        </summary>
                        <ul className="mt-3 flex flex-col gap-2">
                          {draft.dropped.map((d, i) => (
                            <li key={i}>{d.text}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </>
                )}
              </div>

              {draft && !readOnly ? <ApproveCard chart={chart} problems={problems} ack={ack} setAck={setAck} busy={busy || running || editing} onApprove={approve} onUnapprove={unapprove} /> : null}
              {draft && chart.approved ? <OutputCard chart={chart} /> : null}
              {draft && readOnly && chart.approved ? (
                <p className="text-[14px] text-graphite">
                  Reviewed by {chart.approved.by} on <time dateTime={chart.approved.at} suppressHydrationWarning>{formatDate(chart.approved.at)}</time>.
                </p>
              ) : null}
            </div>

            <PagePane chart={chart} page={page} setPage={openPage} fact={selected ? factById.get(selected) : undefined} onPick={pick} onClear={() => setSelected(null)} />
          </div>

          <ApiCallsPanel calls={chart.calls} />
          {calls.length ? (
            <p className="text-[14px] text-graphite">
              {calls.filter((c) => c.path.includes("text-to-json")).length} Text to JSON requests · {calls.filter((c) => c.path.includes("chat")).length} M1 calls
              {tokens ? ` · ${tokens.toLocaleString()} M1 tokens` : ""} · about ${spent.toFixed(3)} at list prices
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}

// ---------- Pages ----------

function PagePane({ chart, page, setPage, fact, onPick, onClear }: { chart: Chart; page: number; setPage: (n: number) => void; fact?: Fact; onPick: (id: string, at?: number) => void; onClear: () => void }) {
  const p: Page | undefined = chart.pages.find((x) => x.n === page) ?? chart.pages[0];
  const [showImage, setShowImage] = useState(false);
  const markRef = useRef<HTMLElement>(null);
  const cite = fact?.cites.find((c) => c.page === p?.n);
  const at = p && cite ? findQuote(p.text, cite.quote) : null;
  useEffect(() => {
    markRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [fact?.id, page]);
  if (!p) return null;
  const total = chart.pages.length;
  return (
    <div className="flex flex-col gap-3 rounded-[16px] border border-fog bg-paper p-6 lg:sticky lg:top-6 lg:max-h-[calc(100vh-48px)] lg:overflow-hidden md:p-8">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => setPage(Math.max(1, p.n - 1))} disabled={p.n <= 1} aria-label="Previous page">
          <ChevronLeft aria-hidden className="h-4 w-4" strokeWidth={1.5} />
        </Button>
        <Select aria-label="Page" value={p.n} onChange={(e) => setPage(Number(e.target.value))} className="w-auto py-1.5 text-[14px]">
          {chart.pages.map((x) => (
            <option key={x.n} value={x.n}>
              Page {x.n} of {total}
              {x.header?.docType ? ` · ${x.header.docType}` : ""}
              {x.status !== "ok" ? ` (${x.status === "other_patient" ? "excluded" : x.status})` : ""}
            </option>
          ))}
        </Select>
        <Button size="sm" variant="secondary" onClick={() => setPage(Math.min(total, p.n + 1))} disabled={p.n >= total} aria-label="Next page">
          <ChevronRight aria-hidden className="h-4 w-4" strokeWidth={1.5} />
        </Button>
        {p.image ? (
          <Button size="sm" variant="secondary" onClick={() => setShowImage(!showImage)}>
            <ImageIcon aria-hidden className="h-4 w-4" strokeWidth={1.5} />
            {showImage ? "Show text" : "Show scan"}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {p.header?.date ? <Badge tone="outline">{formatDay(p.header.date)}</Badge> : null}
        {p.header?.author ? <Badge tone="outline">{p.header.author}</Badge> : null}
        <Badge tone="outline">{p.source === "ocr" ? `Read by OCR · ${p.confidence ?? "?"}% confidence` : "Text"}</Badge>
        {p.status !== "ok" ? <Badge tone="sky">{p.status === "other_patient" ? "Excluded: another patient" : p.status === "duplicate" ? `Repeat of page ${p.duplicateOf}` : "Blank"}</Badge> : null}
      </div>
      {p.note ? <p className="rounded-[16px] border border-ink p-3 text-[14px]">{p.note}</p> : null}
      {fact ? (
        <div className="flex items-start gap-2 rounded-[16px] bg-cream p-3 text-[14px]">
          <span className="flex flex-1 flex-col gap-1">
            <span>
              <span className="font-mono font-semibold">{fact.id}</span> {fact.label}
              {fact.date ? ` · ${formatDay(fact.date)}${fact.dateFrom === "page" ? " (date of the page)" : ""}` : " · no date"}.{" "}
              {cite ? (at ? "Highlighted below." : cite.quote ? `Not found word for word on this page: "${cite.quote}"` : "No quote.") : "Not on this page."}
            </span>
            {fact.cites.length > 1 ? (
              <span className="flex flex-wrap items-center gap-1">
                Also on:
                {fact.cites.map((c) => (
                  <button key={c.page} type="button" onClick={() => onPick(fact.id, c.page)} className={`rounded-[30px] border px-2 py-0.5 font-mono text-[11px] ${c.page === p.n ? "border-ink bg-sky/40" : "border-fog bg-paper hover:border-ink"}`}>
                    p. {c.page}
                  </button>
                ))}
              </span>
            ) : null}
          </span>
          <button type="button" onClick={onClear} aria-label="Clear highlight" className="rounded-full p-1 hover:bg-paper">
            <X aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
      ) : (
        <p className="text-[14px] text-graphite">Click a fact chip, a page number or a timeline row to see the words it came from.</p>
      )}
      {showImage && p.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/charts/${chart.id}/pages/${p.n}`} alt={`Scan of page ${p.n}`} className="min-h-0 w-full overflow-y-auto rounded-[4px] border border-fog object-contain" />
      ) : (
        <pre className={`min-h-0 overflow-y-auto font-sans text-[15px] leading-relaxed whitespace-pre-wrap ${p.status === "other_patient" ? "opacity-50" : ""}`}>
          {at ? (
            <>
              {p.text.slice(0, at.start)}
              <mark ref={markRef} className="rounded-[4px] bg-sky/60 px-0.5 text-ink">
                {p.text.slice(at.start, at.end)}
              </mark>
              {p.text.slice(at.end)}
            </>
          ) : (
            p.text || "(no text)"
          )}
        </pre>
      )}
    </div>
  );
}

// ---------- Timeline ----------

function Timeline({ facts, selected, onPick, eventDate }: { facts: Fact[]; selected: string | null; onPick: (id: string, at?: number) => void; eventDate?: string }) {
  const [type, setType] = useState<"all" | Fact["type"]>("all");
  const types = [...new Set(facts.map((f) => f.type))];
  const shown = facts.filter((f) => type === "all" || f.type === type);
  if (!facts.length) return <p className="text-graphite">No facts yet. Read the pages first.</p>;
  const eventAt = eventDate ? shown.findIndex((f) => f.date && f.date >= eventDate) : -1;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-[14px]">
        <label htmlFor="type-filter">Show</label>
        <Select id="type-filter" value={type} onChange={(e) => setType(e.target.value as typeof type)} className="w-auto py-1.5 text-[14px]">
          <option value="all">All facts ({facts.length})</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t]} ({facts.filter((f) => f.type === t).length})
            </option>
          ))}
        </Select>
        <span className="text-graphite">Built in plain code from the facts, in date order. Copies on several pages are one row.</span>
      </div>
      <table className="w-full border-collapse text-[14px]">
        <thead>
          <tr className="border-b border-ink text-left">
            <th className="py-2 pr-3 font-semibold">Date</th>
            <th className="py-2 pr-3 font-semibold">Type</th>
            <th className="py-2 pr-3 font-semibold">Fact</th>
            <th className="py-2 font-semibold">Pages</th>
          </tr>
        </thead>
        <tbody>
          {shown.flatMap((f, i) => {
            const rows: ReactNode[] = [];
            if (eventDate && i === eventAt) {
              rows.push(
                <tr key="event" className="border-b border-ink">
                  <td colSpan={4} className="py-2 font-semibold">
                    {formatDay(eventDate)}: the event (accident or injury)
                  </td>
                </tr>,
              );
            }
            const newDate = i === 0 || f.date !== shown[i - 1].date;
            rows.push(
              <tr key={f.id} className={`border-b border-fog align-top ${selected === f.id ? "bg-sky/20" : ""}`}>
                <td className="py-1.5 pr-3 whitespace-nowrap text-graphite">{newDate ? (f.date ? `${formatDay(f.date)}${f.dateFrom === "page" ? "*" : ""}` : "No date") : ""}</td>
                <td className="py-1.5 pr-3 whitespace-nowrap">{TYPE_LABELS[f.type]}</td>
                <td className="py-1.5 pr-3">
                  <button type="button" className="text-left hover:underline" onClick={() => onPick(f.id)}>
                    <span className="font-mono text-[11px] text-graphite">{f.id}</span> {f.label}
                    {f.cites.every((c) => !c.found) ? <TriangleAlert aria-label="Words not found on the page" className="ml-1 inline h-3.5 w-3.5 align-[-2px]" strokeWidth={1.5} /> : null}
                  </button>
                </td>
                <td className="py-1.5">
                  <span className="flex flex-wrap gap-1">
                    {f.cites.map((c) => (
                      <button key={c.page} type="button" onClick={() => onPick(f.id, c.page)} className="rounded-[30px] border border-fog bg-cream px-2 py-0.5 font-mono text-[11px] hover:border-ink">
                        {c.page}
                      </button>
                    ))}
                  </span>
                </td>
              </tr>,
            );
            return rows;
          })}
        </tbody>
      </table>
      <p className="text-[12px] text-graphite">* No date of its own: the date of service of the page it is on.</p>
    </div>
  );
}

// ---------- Cards ----------

function FlagsCard({ flags, factById, onPage, onPick, selected }: { flags: Flag[]; factById: Map<string, Fact>; onPage: (n: number) => void; onPick: (id: string) => void; selected: string | null }) {
  const order: Flag["kind"][] = ["other_patient", "conflict", "injection", "gap", "low_ocr", "duplicate", "undated", "quote"];
  const sorted = [...flags].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  return (
    <div className="flex flex-col gap-4 rounded-[16px] border border-ink bg-paper p-6 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[24px] font-medium tracking-[-0.02em]">Found in the records: {flags.length} to read</h2>
        <span className="text-[14px] text-graphite">Plain code, no model. The app shows both sides of a conflict and never picks one.</span>
      </div>
      <ul className="flex flex-col gap-3">
        {sorted.map((f) => (
          <li key={f.id} className="flex flex-col gap-1.5 border-t border-fog pt-3 first:border-0 first:pt-0 md:flex-row md:items-start md:gap-4">
            <span className="w-[150px] shrink-0">
              <Badge tone={f.kind === "conflict" || f.kind === "other_patient" || f.kind === "injection" ? "sky" : "outline"}>{`${f.id} · ${FLAG_LABELS[f.kind]}`}</Badge>
            </span>
            <span className="flex flex-1 flex-col gap-1.5 text-[15px]">
              <span>{f.text}</span>
              <span className="flex flex-wrap gap-1">
                {f.factIds.length && f.kind === "conflict"
                  ? f.factIds.map((id) => <FactChip key={id} fact={factById.get(id)} id={id} active={selected === id} onClick={() => onPick(id)} />)
                  : f.pages.map((n) => (
                      <button key={n} type="button" onClick={() => onPage(n)} className="rounded-[30px] border border-fog bg-cream px-2 py-0.5 font-mono text-[11px] hover:border-ink">
                        Page {n}
                      </button>
                    ))}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FactChip({ fact, id, active, onClick }: { fact?: Fact; id: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={fact ? `${fact.label}${fact.cites[0]?.quote ? `: "${fact.cites[0].quote}"` : ""}` : id}
      aria-label={`Show ${id} on page ${fact?.cites[0]?.page ?? "?"}${fact ? `: ${fact.label}` : ""}`}
      className={`inline-flex max-w-[280px] items-center gap-1 truncate rounded-[30px] border px-2 py-0.5 font-mono text-[11px] whitespace-nowrap hover:border-ink ${active ? "border-ink bg-sky/40" : "border-fog bg-cream"}`}
    >
      <span className="font-semibold">{id}</span>
      {fact ? <span className="truncate">· {fact.label}</span> : null}
    </button>
  );
}

function ChecksCard({ chart, problems }: { chart: Chart; problems: Issue[] }) {
  const draft = chart.draft.result!;
  const fixable = problems.filter((p) => !p.noRewrite);
  return (
    <div className={`flex flex-col gap-4 rounded-[16px] border bg-paper p-6 md:p-8 ${fixable.length ? "border-ink" : "border-fog"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[24px] font-medium tracking-[-0.02em]">{fixable.length ? `Summary: ${fixable.length} thing${fixable.length === 1 ? "" : "s"} to check` : "Summary: all checks passed"}</h2>
        <span className="text-[14px] text-graphite">{draft.attempts === 2 ? "M1 rewrote the summary once to fix what the first checks found." : "First draft of the summary."}</span>
      </div>
      <ul className="grid gap-2 md:grid-cols-2">
        {draft.checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2 text-[15px]">
            {c.pass ? <Check aria-label="Passed" className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} /> : <TriangleAlert aria-label="Needs a look" className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />}
            <span>
              <span className="font-medium">{c.label}</span> <span className="text-graphite">· {c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      {fixable.length ? (
        <ul className="flex flex-col gap-1 border-t border-fog pt-4 text-[14px]">
          {fixable.map((p, i) => (
            <li key={i}>• {p.text}</li>
          ))}
        </ul>
      ) : null}
      <p className="text-[12px] text-graphite">Checks are plain code: they compare every sentence with the facts it cites, and every fact with its page. They do not replace your review.</p>
    </div>
  );
}

function ApproveCard({ chart, problems, ack, setAck, busy, onApprove, onUnapprove }: { chart: Chart; problems: Issue[]; ack: boolean; setAck: (v: boolean) => void; busy: boolean; onApprove: () => void; onUnapprove: () => void }) {
  if (chart.approved) {
    return (
      <div className="flex flex-col gap-3 rounded-[16px] border border-fog bg-paper p-6 md:flex-row md:items-center">
        <Check aria-hidden className="h-5 w-5" strokeWidth={1.5} />
        <p className="flex-1 text-[15px]">
          Reviewed by {chart.approved.by} on <time dateTime={chart.approved.at} suppressHydrationWarning>{formatDate(chart.approved.at)}</time>
          {chart.approved.acknowledgedIssues ? `, with ${chart.approved.acknowledgedIssues} flagged item${chart.approved.acknowledgedIssues === 1 ? "" : "s"} read` : ""}.
        </p>
        <Button size="sm" variant="secondary" onClick={onUnapprove} disabled={busy}>
          Take back review
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6">
      <h2 className="text-[18px] font-medium">Mark the summary reviewed</h2>
      <p className="text-[14px] text-graphite">Read each sentence against its pages, and read every flag above. Fix or remove what the records do not say. The summary cannot be printed until you mark it reviewed, and the app never sends anything on its own.</p>
      {problems.length ? (
        <label className="flex items-start gap-2 text-[14px]">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-1" />I read the {problems.length} flagged item{problems.length === 1 ? "" : "s"} and the summary is right as written.
        </label>
      ) : null}
      <div>
        <Button onClick={onApprove} disabled={busy || (problems.length > 0 && !ack)}>
          <Check aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          Mark reviewed
        </Button>
      </div>
    </div>
  );
}

function OutputCard({ chart }: { chart: Chart }) {
  return (
    <div className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6">
      <h2 className="text-[18px] font-medium">Use it</h2>
      <p className="text-[14px] text-graphite">Print the summary or save it as a PDF: the summary with page citations, the flags, and the full timeline. The app never sends anything itself.</p>
      <div className="flex flex-wrap gap-2">
        <Link href={`/summary/${chart.id}`} target="_blank" className={buttonClass("secondary", "sm")}>
          <FileText aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          Summary and PDF
        </Link>
      </div>
    </div>
  );
}
