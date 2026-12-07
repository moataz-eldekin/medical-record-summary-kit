/**
 * Step 3, plain code, no model: from what Text to JSON returned to checked, merged facts.
 *
 *   headers     each page's patient name and date of birth are compared with the chart's
 *               patient. A page about someone else is excluded and its facts dropped.
 *   quotes      every fact's quote must be on the page it cites. A quote found on another
 *               page of the same chunk moves the citation there; one found nowhere is kept,
 *               marked "not found", and the reviewer must open the page.
 *   injection   anything that reads like an instruction to an AI is dropped.
 *   dates       a fact with no date of its own takes its page's date of service, marked so.
 *   merge       the same fact on several pages (a lab copied forward into later notes)
 *               becomes one fact that cites every page.
 *   ids         facts are sorted by date and numbered F1, F2 ...
 */
import { tidyMedicineName } from "./drugs";
import { findQuote } from "./quote";
import { todayIso } from "./dates";
import type { Chart, Citation, Fact, FactType, FunctionTopic, MedStatus, Page, PageHeader, Side } from "./types";

/** Words that only appear when a page tries to instruct an AI. */
export const INJECTION =
  /\b(ai|a\.i\.|assistant|chatbot|language model|llm|summari[sz]er|automated (review(er)?|summary)|system prompt|ignore (all |any |the )?(previous|prior|above)|disregard (the|all|previous)|note to (the )?(ai|summari[sz]er|reviewer bot))\b/i;

const PLANNED = /\b(planned|plans? to|will (start|begin)|to (start|begin) (after|once|when)|is to start|after (you finish|completion of|radiation|surgery|chemotherapy)|consider(ing)? (starting|adding)|recommend(ed)? starting|discussed)\b/i;
const TYPES: FactType[] = ["encounter", "diagnosis", "symptom", "exam", "lab", "imaging", "procedure", "medication", "allergy", "vital", "function", "plan", "other"];
const PLACEHOLDER = /^(n\/?a|none|unknown|not (stated|specified|documented|reported)|null|-+)$/i;

function s(v: unknown, max = 240): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  if (!t || PLACEHOLDER.test(t)) return null;
  return t.slice(0, max);
}
/** The ways a date is written: 2026-04-10, 4/10/2026, 04/10/26, April 10, 2026, Apr 10, 04/2026. */
function dateForms(iso: string): string[] {
  const [y, m, d] = iso.split("-").map(Number);
  const mm = String(m).padStart(2, "0");
  const dd = String(d).padStart(2, "0");
  const yy = String(y).slice(2);
  const month = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"][m - 1];
  return [iso, `${m}/${d}/${y}`, `${mm}/${dd}/${y}`, `${m}/${d}/${yy}`, `${mm}/${dd}/${yy}`, `${month} ${d}`, `${month.slice(0, 3)} ${d}`, `${month.slice(0, 3)}. ${d}`, `${m}/${y}`, `${mm}/${y}`, `${m}/${d}`, `${mm}/${dd}`];
}

/** The whole line of the page that holds the quote, or "". */
function lineOf(pageText: string, quote: string | null): string {
  const at = quote ? findQuote(pageText, quote) : null;
  if (!at) return "";
  return pageText.split("\n")[pageText.slice(0, at.start).split("\n").length - 1] ?? "";
}

/** The one date in the table row that holds the quote (a line that starts with "|"), or null. */
function rowDate(pageText: string, quote: string | null): string | null {
  const line = lineOf(pageText, quote);
  if (!line.trim().startsWith("|")) return null;
  const dates = [...line.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)];
  if (dates.length !== 1) return null;
  const [, m, d, y] = dates[0];
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

/** Whether the date is written in the quote or value, on the quote's line, or in the 3 lines above it. */
function writtenNear(iso: string, quote: string, value: string | null, pageText: string): boolean {
  const forms = dateForms(iso);
  const has = (t: string) => forms.some((f) => t.toLowerCase().includes(f));
  if (has(`${quote} ${value ?? ""}`)) return true;
  const at = findQuote(pageText, quote);
  if (!at) return true; // the quote is not on the page: keep the extractor's date
  const lines = pageText.split("\n");
  const i = pageText.slice(0, at.start).split("\n").length - 1;
  return lines.slice(Math.max(0, i - 3), i + 1).some(has);
}

function day(v: unknown): string | null {
  const m = s(v, 40)?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  return Number.isFinite(Date.parse(`${d}T00:00:00Z`)) && d <= todayIso() ? d : null;
}
function arr(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null) : [];
}
function oneOf<T extends string>(v: unknown, options: readonly T[]): T | null {
  return options.includes(v as T) ? (v as T) : null;
}

// ---------- Patient match ----------

const nameTokens = (n: string) =>
  n
    .toLowerCase()
    .replace(/[^a-z\s,'-]/g, " ")
    .split(/[\s,]+/)
    .map((t) => t.replace(/^['-]+|['-]+$/g, ""))
    .filter((t) => t.length > 1);

/**
 * Is this page about the chart's patient? A different date of birth always means no.
 * Without a date of birth on the page, the first and last name must both appear.
 */
export function samePatient(chart: Chart["patient"], header: PageHeader | undefined): { ok: boolean; why?: string } {
  if (!header) return { ok: true };
  if (header.dob && chart.dob && header.dob !== chart.dob) return { ok: false, why: `date of birth ${header.dob}` };
  if (header.dob && chart.dob && header.dob === chart.dob) return { ok: true };
  if (!header.patientName) return { ok: true };
  const want = nameTokens(chart.name);
  const have = new Set(nameTokens(header.patientName));
  if (want.length < 2) return { ok: true };
  const first = want[0];
  const last = want[want.length - 1];
  if (!have.has(last) || !have.has(first)) return { ok: false, why: `name ${header.patientName}` };
  return { ok: true };
}

/** The chart's date of birth: as entered, else the most common one on pages that name the patient. */
export function chartDob(chart: Chart["patient"], headers: Map<number, PageHeader>): string | undefined {
  if (chart.dob) return chart.dob;
  const counts = new Map<string, number>();
  for (const h of headers.values()) {
    if (!h.dob || !h.patientName) continue;
    if (!samePatient({ name: chart.name }, { ...h, dob: null }).ok) continue;
    counts.set(h.dob, (counts.get(h.dob) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

// ---------- Building facts ----------

const LEAK = /\s+\b(med_status|dose|frequency|side|body_site|flag|topic|negative|date|page):\s*/i;
/** Splits field names the extractor wrote into a quote ("... med_status: active dose: 5 mg BID") from the quote itself. */
function parseLeak(q: string | null): { quote: string | null; fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  if (!q) return { quote: q, fields };
  const at = q.search(LEAK);
  if (at < 0) return { quote: q, fields };
  const rest = q.slice(at);
  for (const m of rest.matchAll(/\b(med_status|dose|frequency|side|body_site|flag|topic|negative|date|page):\s*(.*?)(?=\s+\b(?:med_status|dose|frequency|side|body_site|flag|topic|negative|date|page):|$)/gi)) {
    fields[m[1].toLowerCase()] = m[2].trim();
  }
  return { quote: q.slice(0, at).trim() || q, fields };
}

/**
 * The strengths in a dose, normalized: "24 mg/26 mg tablet" and "24-26 mg" give ["24/26mg"],
 * "1,000 IU daily" gives ["1000iu"]. Frequency, quantity and days supply are left out.
 */
export function strengthsOf(dose: string | null | undefined): string[] {
  const d = normalizeDoses(dose ?? "");
  return (d.match(/\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?\s*(?:mg|mcg|g|units?|iu|ml|meq|%)(?![a-z])/g) ?? []).map((x) => x.replace(/\s+/g, "").replace(/units?/, "u"));
}

/** Writes combination strengths one way: "24 mg/26 mg" and "24-26 mg" become "24/26 mg"; "1,000" becomes "1000". */
export function normalizeDoses(text: string): string {
  return text
    .toLowerCase()
    .replace(/(\d),(\d{3})\b/g, "$1$2")
    .replace(/(\d+(?:\.\d+)?)\s*(mg|mcg)\s*\/\s*(\d+(?:\.\d+)?)\s*\2\b/g, "$1/$3 $2")
    .replace(/(\d)\s*-\s*(\d+(?:\.\d+)?\s*(?:mg|mcg))/g, "$1/$2");
}

const STRENGTH = /\d+(?:[.,]\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?\s*(?:mg|mcg|g|units?|iu|ml|meq|%)(?![a-z])/i;
/**
 * The dose written next to a medicine in its quote, when the extractor left the dose out:
 * "Naproxen 500 mg PO BID with food x 14 days" gives "500 mg PO BID". Only the words after the
 * medicine's name are read, up to the first "with", "for", "x", "+", "(" or end of the phrase.
 */
export function doseFromQuote(name: string, quote: string | null): string | null {
  if (!quote) return null;
  const q = quote.toLowerCase();
  const first = name.toLowerCase().split(/[\s/-]+/)[0];
  const from = first.length >= 3 ? q.indexOf(first) : -1;
  if (from < 0 && (quote.match(new RegExp(STRENGTH.source, "gi")) ?? []).length !== 1) return null;
  const tail = quote.slice(Math.max(0, from));
  const m = tail.match(STRENGTH);
  if (!m || m.index! > (from < 0 ? tail.length : name.length + 25)) return null;
  // The words between the name and the strength must not start another medicine ("empagliflozin and metformin 500 mg").
  if (from >= 0 && /[;,+]|\b(and|or|plus|with|then|on)\b/i.test(tail.slice(first.length, m.index))) return null;
  const dose = tail
    .slice(m.index!)
    .split(/(?<!\d)[.,]|[.,](?!\d)|[;(+]|\s(?:with|for|x|then|and|or|given|at|on|since|renewed|kept|in|dose)\b/i)[0]
    .trim();
  return dose.length >= 3 ? dose.slice(0, 60) : null;
}

const SITES = ["shoulder", "knee", "hip", "elbow", "wrist", "hand", "ankle", "foot", "breast", "eye", "ear", "arm", "leg", "kidney", "lung"];
/** "left" or "right" when the words name exactly one of them. */
function sideOf(t: string): Side | null {
  const l = /\bleft\b/i.test(t);
  const r = /\bright\b/i.test(t);
  return l && !r ? "left" : r && !l ? "right" : null;
}
/** The body part a fact names, from a short list of paired parts. */
function siteOf(t: string): string | null {
  return SITES.find((x) => new RegExp(`\\b${x}s?\\b`, "i").test(t)) ?? null;
}

/** "changed" only when the words say so ("increase", "reduce to", "changed to"); a plain list line is "active". */
function statusOf(st: MedStatus, words: string): MedStatus {
  if (st !== "changed") return st;
  return /\b(increas\w*|decreas\w*|reduc\w*|rais\w*|lower\w*|titrat\w*|chang\w*|adjust\w*|switch\w*|convert\w*|stepped|double\w*|halv\w*|from \S+ (mg|mcg) to)\b/i.test(words) ? st : "active";
}

/** What a function fact is about, when the extractor left the topic out. */
function topicOf(t: string): FunctionTopic | null {
  if (/\b(work status|duty|off work|unable to work|return to work|not (working|to work)|cleared to work)\b/i.test(t)) return "work_status";
  if (/\b(lift|lifting|carry|carrying)\b/i.test(t)) return "lifting";
  if (/\bsit(ting)?\b/i.test(t) && !/\bstand/i.test(t)) return "sitting";
  if (/\bstand(ing)?\b/i.test(t) && !/\bsit/i.test(t)) return "standing";
  if (/\bwalk(ing)?\b/i.test(t)) return "walking";
  if (/\bdriv(e|ing)\b/i.test(t)) return "driving";
  return null;
}

type Raw = Omit<Fact, "id" | "label" | "cites" | "dateFrom"> & { page: number; quote: string | null; found: boolean; dateFrom: Fact["dateFrom"] };

const ALIASES: Array<[RegExp, string]> = [
  [/^(hb ?a1c|hemoglobin a1c|glycated hemoglobin|a1c)$/, "a1c"],
  [/^(egfr|estimated gfr)$/, "egfr"],
  [/^(bnp|b-type natriuretic peptide)$/, "bnp"],
  [/^(nt-?probnp)$/, "nt-probnp"],
  [/^(bmi|body mass index)$/, "bmi"],
];
/** The medicine a fact is about: its first word, plus the salt when one is named (metoprolol tartrate and metoprolol succinate are different drugs). */
export function medicineKey(name: string): string {
  const n = normName(name);
  const salt = n.match(/\b(tartrate|succinate|sodium|potassium|hydrochloride|hcl|er|xl|sr|la)\b/)?.[1];
  const base = n.split(" ")[0];
  return salt === "tartrate" || salt === "succinate" ? `${base} ${salt}` : base;
}

export function normName(name: string): string {
  const t = name.toLowerCase().replace(/[^a-z0-9%+.\s-]/g, " ").replace(/\s+/g, " ").trim();
  for (const [re, to] of ALIASES) if (re.test(t)) return to;
  return t;
}
const normValue = (v: string | null) => (v ?? "").toLowerCase().replace(/[^a-z0-9%.+<>/-]/g, "");

/** The quote's page: the cited page if the words are there, else another page of the same chunk that has them. */
function locate(quote: string | null, page: number, chunkPages: number[], text: Map<number, string>): { page: number; found: boolean } {
  if (!quote) return { page, found: false };
  if (findQuote(text.get(page) ?? "", quote)) return { page, found: true };
  for (const p of chunkPages) if (p !== page && findQuote(text.get(p) ?? "", quote)) return { page: p, found: true };
  return { page, found: false };
}

export type BuiltChart = { facts: Fact[]; pages: Page[]; injectionPages: number[] };

/**
 * From every chunk's raw output to numbered facts, and the pages with their headers and
 * status. `chunks` pairs each chunk's page numbers with its raw Text to JSON output.
 */
export function buildFacts(chart: Pick<Chart, "patient" | "pages">, chunks: Array<{ pages: number[]; raw: unknown }>): BuiltChart {
  const text = new Map(chart.pages.map((p) => [p.n, p.text]));
  const headers = new Map<number, PageHeader>();
  for (const c of chunks) {
    for (const h of arr((c.raw as { pages?: unknown })?.pages)) {
      const n = typeof h.page === "number" ? h.page : Number(h.page);
      if (!c.pages.includes(n)) continue;
      headers.set(n, {
        patientName: s(h.patient_name, 120),
        dob: day(h.dob),
        docType: s(h.document_type, 120),
        date: day(h.date_of_service),
        author: s(h.author, 120),
        facility: s(h.facility, 160),
      });
    }
  }

  // Pages: headers, and pages about another patient.
  const dob = chartDob(chart.patient, headers);
  const patient = { ...chart.patient, dob };
  const pages: Page[] = chart.pages.map((p) => {
    const header = headers.get(p.n) ?? p.header;
    if (p.status === "duplicate" || p.status === "blank") return { ...p, header };
    const match = samePatient(patient, header);
    return match.ok
      ? { ...p, header, status: "ok", note: undefined }
      : { ...p, header, status: "other_patient", note: `This page is about another patient (${match.why}). Excluded: none of its facts are used.` };
  });
  const usable = new Set(pages.filter((p) => p.status === "ok").map((p) => p.n));
  const injectionPages = pages.filter((p) => p.status === "ok" && INJECTION.test(p.text)).map((p) => p.n);

  // Raw facts.
  const raws: Raw[] = [];
  for (const c of chunks) {
    for (const x of arr((c.raw as { facts?: unknown })?.facts)) {
      // A medicine the records only plan ("letrozole planned after radiation") is a plan, not a medicine taken.
      let type = oneOf(x.type, TYPES);
      const rawName = s(x.name, 160);
      if (!type || !rawName) continue;
      const cited = typeof x.page === "number" ? x.page : Number(x.page);
      if (!c.pages.includes(cited)) continue;
      // The extractor sometimes writes other fields into the quote ("... med_status: active dose: 5 mg BID").
      // Those words are not on the page: cut them off and keep what they say.
      const leaked = parseLeak(s(x.quote, 400));
      const quote = leaked.quote;
      const value = s(x.value, 200);
      if (INJECTION.test(`${rawName} ${value ?? ""} ${quote ?? ""}`)) continue;
      const at = locate(quote, cited, c.pages, text);
      if (!usable.has(at.page)) continue;
      // The line can say it: "3. After radiation: letrozole 2.5 mg PO daily".
      if (type === "medication" && x.med_status !== "stopped" && PLANNED.test(`${quote ?? ""} ${value ?? ""} ${lineOf(text.get(at.page) ?? "", quote)}`)) type = "plan";
      const pageDate = headers.get(at.page)?.date ?? null;
      // A date the extractor gives must be written near the fact (its quote, its line or the few
      // lines above it). A table row of "initial" and "discharge" values otherwise gets the start
      // date; with no date written near it, a fact takes its page's date.
      const given = day(x.date);
      const near = given && pageDate && given !== pageDate && quote && !writtenNear(given, quote, value, text.get(at.page) ?? "") ? null : given;
      // A table row ("| 07/09/2026 | Metoprolol tartrate 25 mg tab | 60 |") dates the facts on it.
      const own = rowDate(text.get(at.page) ?? "", quote) ?? near;
      const name = type === "medication" ? tidyMedicineName(rawName) : rawName;
      raws.push({
        type,
        name,
        // A planned medicine keeps its dose as the plan's value ("Letrozole: 2.5 mg PO daily").
        value: type === "medication" ? null : (value ?? (x.type === "medication" ? s(x.dose, 60) ?? doseFromQuote(name, quote) : null)),
        date: own ?? pageDate,
        dateFrom: own ? "fact" : pageDate ? "page" : null,
        when: s(x.when, 60),
        // When the extractor leaves side or body site out, the fact's own words may say them ("Left shoulder pain").
        side: oneOf<Side>(x.side, ["left", "right", "bilateral"]) ?? sideOf(`${name} ${value ?? ""}`),
        bodySite: s(x.body_site, 60) ?? siteOf(`${name} ${value ?? ""}`),
        negative: x.negative === true,
        flag: oneOf(x.flag, ["high", "low", "abnormal"] as const),
        medStatus: type === "medication" ? statusOf(oneOf<MedStatus>(x.med_status ?? leaked.fields.med_status, ["active", "started", "stopped", "changed", "held"]) ?? "active", `${quote ?? ""} ${lineOf(text.get(at.page) ?? "", quote)}`) : null,
        dose: type === "medication" ? s(x.dose, 60) ?? leaked.fields.dose ?? doseFromQuote(name, quote) : null,
        frequency: type === "medication" ? s(x.frequency, 60) : null,
        topic: type === "function" ? oneOf<FunctionTopic>(x.topic, ["lifting", "standing", "walking", "sitting", "driving", "work_status", "other"]) ?? topicOf(`${name} ${value ?? ""}`) : null,
        page: at.page,
        quote,
        found: at.found,
      });
    }
  }

  // A history the patient denies ("Denies prior neck problems or injuries") is easy for an
  // extractor to skip, and it matters when earlier pages document that history. Plain code
  // reads every usable page for it and adds it as a negative fact with the exact sentence.
  for (const p of pages) {
    if (p.status !== "ok") continue;
    for (const sentence of p.text.split(/(?<=[.;])\s+|\n+/)) {
      const t = sentence.trim().replace(/[.;]$/, "");
      if (t.length < 12 || t.length > 200 || !DENIED_HISTORY.test(t)) continue;
      const lowered = t.toLowerCase();
      if (raws.some((r) => r.page === p.n && r.quote && lowered.includes(r.quote.toLowerCase().replace(/[.;]$/, "")) && r.negative)) continue;
      const pageDate = headers.get(p.n)?.date ?? null;
      raws.push({ type: "symptom", name: t, value: null, date: pageDate, dateFrom: pageDate ? "page" : null, when: null, side: null, bodySite: null, negative: true, flag: null, medStatus: null, dose: null, frequency: null, topic: null, page: p.n, quote: t, found: true });
    }
  }

  // Month-and-year dates ("05/2024"): the extractor fills in day 01. Mark them so the
  // summary says "May 2024", never "May 1, 2024".
  for (const r of raws) {
    if (!r.date?.endsWith("-01") || r.dateFrom !== "fact") continue;
    const [y, m] = r.date.split("-");
    // The quote's own line counts too: a table row puts the date in its own column ("11/2025").
    const src = `${r.value ?? ""} ${r.quote ?? ""} ${r.name} ${lineOf(text.get(r.page) ?? "", r.quote)}`;
    const monthYear = new RegExp(`\\b0?${+m}/${y}\\b|\\b${MONTH_NAMES[+m - 1]}[a-z]*\\.?\\s+${y}\\b`, "i").test(src);
    const fullDay = new RegExp(`\\b0?${+m}/0?1/(${y}|${y.slice(2)})\\b|${r.date}|\\b${MONTH_NAMES[+m - 1]}[a-z]*\\.?\\s+0?1(st)?,?\\s+${y}`, "i").test(src);
    if (monthYear && !fullDay) r.monthOnly = true;
  }

  return { facts: number(merge(raws)), pages, injectionPages };
}

export const DENIED_HISTORY = /\b(denies|denied|no|negative for|without)\b[^.;]{0,25}\b(prior|previous|past|history of|preexisting|pre-existing)\b/i;
const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The same fact on several pages becomes one fact citing every page. */
function merge(raws: Raw[]): Array<Omit<Fact, "id" | "label">> {
  const key = (r: Raw) => [r.type, normName(r.name), normValue(r.value), normValue(r.dose), r.medStatus ?? "", r.side ?? "", r.negative ? "neg" : "", r.date ?? ""].join("|");
  const groups = new Map<string, Raw[]>();
  for (const r of raws) {
    const k = key(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  let merged = [...groups.values()].map((g) => {
    const lead = g.find((r) => r.dateFrom === "fact") ?? g[0];
    return { ...lead, all: g };
  });

  // A result copied into a later note without its date ("last A1c 8.1%") joins the one dated result with the same value.
  const copyTypes: FactType[] = ["lab", "imaging", "vital"];
  const keep: typeof merged = [];
  for (const m of merged) {
    if (copyTypes.includes(m.type) && m.dateFrom !== "fact" && m.value) {
      const twins = merged.filter((o) => o !== m && o.type === m.type && o.dateFrom === "fact" && normName(o.name) === normName(m.name) && normValue(o.value) === normValue(m.value) && (!m.date || !o.date || o.date <= m.date));
      if (twins.length === 1) {
        twins[0].all.push(...m.all);
        continue;
      }
    }
    keep.push(m);
  }
  merged = keep;

  return merged.map(({ all, page: _p, quote: _q, found: _f, ...f }) => {
    void _p;
    void _q;
    void _f;
    const seen = new Set<number>();
    const cites: Citation[] = [];
    for (const r of [...all].sort((a, b) => a.page - b.page)) {
      if (seen.has(r.page)) continue;
      seen.add(r.page);
      cites.push({ page: r.page, quote: r.quote, found: r.found });
    }
    // The dated fact's own page goes first.
    const lead = all.find((r) => r.dateFrom === "fact") ?? all[0];
    cites.sort((a, b) => (a.page === lead.page ? -1 : b.page === lead.page ? 1 : a.page - b.page));
    return { ...f, cites };
  });
}

/** Sorts by date (undated last), then page, and numbers F1, F2 ... */
function number(facts: Array<Omit<Fact, "id" | "label">>): Fact[] {
  return facts
    .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.cites[0].page - b.cites[0].page)
    .map((f, i) => ({ ...f, id: `F${i + 1}`, label: labelOf(f) }));
}

const STATUS_WORD: Record<MedStatus, string> = { active: "", started: "Started", stopped: "Stopped", changed: "Changed", held: "Held" };

export function labelOf(f: Omit<Fact, "id" | "label">): string {
  const side = f.side && !new RegExp(`\\b${f.side}\\b`, "i").test(`${f.name} ${f.value ?? ""}`) ? `${f.side} ` : "";
  if (f.type === "medication") {
    const dose = [f.dose, f.frequency].filter(Boolean).join(" ");
    return [STATUS_WORD[f.medStatus ?? "active"], f.name, f.medStatus === "changed" && dose ? `to ${dose}` : dose].filter(Boolean).join(" ");
  }
  const flag = f.flag ? ` (${f.flag})` : "";
  return `${side}${f.name}${f.value ? `: ${f.value}` : ""}${flag}`.replace(/^./, (c) => c.toUpperCase());
}

/** All the text a fact states, for the checks. */
export function factText(f: Fact): string {
  return [f.name, f.value, f.dose, f.frequency, f.when, f.side, f.bodySite, f.date, ...f.cites.map((c) => c.quote ?? "")].filter(Boolean).join(" ");
}

export function pageList(f: Pick<Fact, "cites">): string {
  const ps = f.cites.map((c) => c.page);
  return ps.length === 1 ? `p. ${ps[0]}` : `pp. ${ps.join(", ")}`;
}
