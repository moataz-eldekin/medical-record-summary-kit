/**
 * The list sections of the summary, built by plain code from the facts (no model):
 *
 *   diagnoses    each distinct diagnosis once, with the date it was first recorded
 *   medications  the latest list, then every start, stop and change with its date
 *   allergies    each allergy, or no known allergies
 *   results      imaging studies (one line per study and date), abnormal labs and key results
 *   treatment    procedures, then medicine starts, stops and changes
 *   work         work status and restrictions, in date order
 *
 * A list built from the facts cannot leave one out or change a number, so M1 only
 * writes the short narrative sections (overview, course of care, last record).
 * A line about a fact that is part of a conflict says so ("see conflict C2").
 */
import { longDay } from "./format";
import { medicineKey, normName } from "./facts";
import { getRules, type ListKind } from "./rules";
import type { Fact, Flag, Purpose, Section, Sentence } from "./types";

const MAX_LINES = 30;
const FLAG_WORDS: Record<string, string> = { other_patient: "Another patient", duplicate: "Repeated page", injection: "Ignored text", low_ocr: "Check the scan", conflict: "Conflict", gap: "Gap in care", undated: "No date" };
/** Work status and restrictions; range-of-motion numbers and test scores are not part of it. */
export const WORK = /\b(work|duty|restrict|lift|return to work|disab|driv|standing|sitting|walking|overhead|lifting)/i;

const when = (f: Fact) => (f.date ? (f.monthOnly ? monthYear(f.date) : longDay(f.date)) : null);
const monthYear = (d: string) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** Cuts long text at a word boundary; the full text is on the page and in the timeline. */
const clip = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, t.lastIndexOf(" ", n))} ...`);
const cap = (t: string) => t.replace(/^./, (c) => c.toUpperCase());
const medKey = (f: Fact) => medicineKey(f.name);
const byDate = (a: Fact, b: Fact) => (a.date ?? "9999").localeCompare(b.date ?? "9999");

function groupBy(facts: Fact[], key: (f: Fact) => string): Fact[][] {
  const m = new Map<string, Fact[]>();
  for (const f of facts) m.set(key(f), [...(m.get(key(f)) ?? []), f]);
  return [...m.values()];
}

/** Builds the code sections of a purpose. Keys match config/summary-rules.json. */
export function buildLists(facts: Fact[], flags: Flag[], purpose: Purpose): Section[] {
  const conflictOf = new Map<string, string>();
  for (const x of flags) if (x.kind === "conflict") for (const id of x.factIds) if (!conflictOf.has(id)) conflictOf.set(id, x.id);
  let n = 0;
  const line = (text: string, group: Fact[]): Sentence => {
    const c = group.map((f) => conflictOf.get(f.id)).find(Boolean);
    return { id: `l${++n}`, text: `${text}${c ? ` See conflict ${c}.` : ""}`, facts: [...new Set(group.map((f) => f.id))] };
  };
  const make: Record<ListKind, () => Sentence[]> = {
    diagnoses: () =>
      groupBy(facts.filter((f) => f.type === "diagnosis" && !f.negative).sort(byDate), (f) => normName(f.name)).map((g) => {
        const first = g[0];
        const later = new Set(g.slice(1).map((f) => f.date).filter((d) => d && d !== first.date)).size;
        return line(`${cap(first.label)}.${when(first) ? ` First recorded ${when(first)}${later ? `, and on ${later} later date${later === 1 ? "" : "s"}` : ""}.` : ""}`, g);
      }),
    medications: () => {
      const meds = facts.filter((f) => f.type === "medication").sort(byDate);
      const latest = groupBy(meds, medKey).map((g) => g[g.length - 1]);
      const out = latest
        .filter((f) => f.medStatus !== "stopped")
        .map((f) => line(`${cap([f.name, f.dose].filter(Boolean).join(" "))}${when(f) ? `, last listed ${when(f)}` : ""}.`, [f]));
      return [...out, ...changes(meds, line)];
    },
    allergies: () =>
      groupBy(facts.filter((f) => f.type === "allergy"), (f) => `${normName(f.name)}|${f.negative}`).map((g) => line(`${cap(g[0].label)}${when(g[0]) ? ` (${when(g[0])})` : ""}.`, g)),
    results: () => {
      const imaging = studies(facts.filter((f) => f.type === "imaging")).map((g) => {
        const head = g.find((f) => MODALITY.test(f.name)) ?? g[0];
        const values = [...new Set(g.map((f) => (f === head || !f.value ? f.value : `${f.name}: ${f.value}`)).filter(Boolean))] as string[];
        // Findings first, routine normal lines last.
        values.sort((a, b) => Number(NORMAL.test(a)) - Number(NORMAL.test(b)));
        const shown = values.slice(0, 4).map((v) => clip(v.replace(/[.\s]+$/, ""), 160)).join("; ");
        return line(`${cap(head.name.replace(/[.\s]+$/, ""))}${when(head) ? `, ${when(head)}` : ""}${shown ? `: ${shown}${values.length > 4 ? `; ${values.length - 4} more finding${values.length - 4 === 1 ? "" : "s"} on the page` : ""}` : ""}.`, g);
      });
      // Abnormal labs, and the key results a reader always needs (config keyResults), normal or not.
      const key = getRules().keyResults ? new RegExp(getRules().keyResults!, "i") : null;
      const flagged = new Set(facts.filter((f) => f.type === "lab" && (f.flag || (key && key.test(f.name)))).map((f) => normName(f.name)));
      const labs = groupBy(facts.filter((f) => f.type === "lab" && flagged.has(normName(f.name))).sort(byDate), (f) => normName(f.name)).map((g) =>
        line(`${cap(g[0].name)}: ${g.map((f) => `${f.value ?? ""}${f.flag ? ` (${f.flag})` : ""}${when(f) ? ` on ${when(f)}` : ""}`).join("; ")}.`, g),
      );
      return [...imaging, ...labs];
    },
    treatment: () => {
      const procedures = groupBy(facts.filter((f) => f.type === "procedure" && !f.negative).sort(byDate), (f) => `${normName(f.name)}|${f.date ?? ""}`).map((g) =>
        line(`${cap(g[0].label)}${when(g[0]) ? `, ${when(g[0])}` : ""}.`, g),
      );
      return [...procedures, ...changes(facts.filter((f) => f.type === "medication").sort(byDate), line)];
    },
    flags: () =>
      flags.map((x) => ({ id: `l${++n}`, text: `${x.id} ${FLAG_WORDS[x.kind] ?? x.kind}: ${x.text.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (d) => longDay(d)).replace(/\b(\d{4}-\d{2})\b(?!-)/g, (d) => monthYear(d))}`, facts: x.factIds })),
    work: () =>
      facts
        .filter((f) => f.type === "function" && WORK.test(`${f.name} ${f.value ?? ""} ${f.topic ?? ""}`))
        .sort(byDate)
        .map((f) => line(`${when(f) ? `${when(f)}: ` : ""}${f.label}.`, [f])),
  };
  return getRules()
    .purposes[purpose].sections.filter((s) => s.list)
    .map((s) => ({ key: s.key, by: "code" as const, sentences: make[s.list!]().slice(0, MAX_LINES) }));
}

const MODALITY = /\b(x-?ray|xr|radiograph|ct|cta|mri|mra|ultrasound|us|echo(cardiogram)?|emg|ncs|nerve conduction|mammogram|dexa|pet|scan|spirometry|ecg|ekg|stress test|angiogram)\b/i;
const NORMAL = /\b(normal|intact|patent|unremarkable|no (significant|acute)|preserved|maintained|clear)\b/i;
const BODY = ["head", "brain", "cervical", "thoracic", "lumbar", "chest", "shoulder", "knee", "hip", "abdomen", "pelvis", "breast", "wrist", "hand", "ankle", "foot", "heart", "lung"];
const bodyOf = (name: string) => BODY.find((b) => name.toLowerCase().replace(/\bc-?spine\b/, "cervical").replace(/\bl-?spine\b/, "lumbar").includes(b)) ?? "";
const modalityOf = (name: string) => (name.match(MODALITY)?.[0] ?? "").toLowerCase().replace(/^x-?ray$|^radiograph$/, "xr");

/**
 * One group per report: a fact that names a study ("MRI cervical spine") starts a study,
 * and the findings after it on the same page and date ("C5-C6 disc: ...") belong to it.
 * The same study restated on a later page joins the first one.
 */
function studies(imaging: Fact[]): Fact[][] {
  const groups: Array<{ key: string; page: number; date: string; facts: Fact[] }> = [];
  let current: (typeof groups)[number] | undefined;
  for (const f of imaging) {
    const page = f.cites[0].page;
    const date = f.date ?? "";
    if (MODALITY.test(f.name)) {
      const key = `${modalityOf(f.name)}|${bodyOf(f.name)}|${date}`;
      const same = groups.find((g) => g.key === key);
      if (same) {
        same.facts.push(f);
        current = same.page === page ? same : current;
        continue;
      }
      current = { key, page, date, facts: [f] };
      groups.push(current);
    } else if (current && current.page === page && current.date === date) {
      current.facts.push(f);
    } else {
      current = { key: `?|${f.id}`, page, date, facts: [f] };
      groups.push(current);
    }
  }
  return groups.map((g) => g.facts);
}

/** Medicine starts, stops, changes and holds, in date order. */
function changes(meds: Fact[], line: (text: string, g: Fact[]) => Sentence): Sentence[] {
  return meds.filter((f) => f.medStatus && f.medStatus !== "active").map((f) => line(`${cap(f.label)}${when(f) ? ` on ${when(f)}` : ""}.`, [f]));
}
