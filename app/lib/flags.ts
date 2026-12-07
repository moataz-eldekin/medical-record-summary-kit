/**
 * Step 3, continued: plain code looks for what a reviewer must see. The app never picks a
 * side in a conflict; it shows both, with their pages, and the summary must state both.
 *
 *   other_patient  a page about someone else (excluded)
 *   duplicate      a page that repeats an earlier one word for word (read once)
 *   injection      a page with text addressed to an AI (that text is ignored)
 *   low_ocr        a scanned page OCR read with low confidence (check it by eye)
 *   conflict       medication doses that differ with no documented change, a medicine listed
 *                  after it was stopped, "no known allergies" next to an allergy, left and right
 *                  for the same body part, a stable finding (tumor grade, receptor status) with
 *                  two values, two work restrictions ordered within a week that disagree, or two
 *                  work statuses (off work, modified, full duty) for overlapping periods
 *   gap            more than gapDays between two dated encounters
 *   undated        facts with no date the timeline can place
 */
import { LOW_OCR_CONFIDENCE } from "./config";
import { addDays, daysBetween } from "./dates";
import { DENIED_HISTORY, medicineKey, strengthsOf } from "./facts";
import { getRules } from "./rules";
import type { Fact, Flag, Page } from "./types";

/** A fact's date as the records give it: "2024-05" for a month-only date, never the 1st. */
const dateOf = (f: Fact) => (f.date && f.monthOnly ? f.date.slice(0, 7) : f.date);
const pagesOf = (fs: Fact[]) => [...new Set(fs.flatMap((f) => f.cites.map((c) => c.page)))].sort((a, b) => a - b);
const pp = (ps: number[]) => (ps.length === 1 ? `page ${ps[0]}` : `pages ${ps.join(", ")}`);
const medKey = (name: string) => medicineKey(name);
/** The strength only ("50 mg daily" and "50mg once a day" are the same dose). Falls back to the whole text. */
const doseOf = (f: Fact) => strengthsOf(f.dose).join("+");
const CHANGE_WORDS = /\b(increase[sd]?|decrease[sd]?|reduce[sd]?|raised|lowered|titrat\w*|stepped (up|down)|switched|converted|changed|from \S+ (mg|mcg) to)\b/i;
/** A pharmacy fill ("25 mg tab, 15 qty, 30 days") names the tablet strength, not the dose taken. */
const isFill = (f: Fact) => /\bqty\b|quantity|dispens|#\s*\d+|days? supply|\d+\s*days\b|refills?/i.test(`${f.dose ?? ""} ${f.cites.map((c) => c.quote ?? "").join(" ")}`);
/** Same dose when the strengths overlap: a titration ("300 mg at night, then 300 mg three times a day") includes the later dose. */
const sameDose = (a: Fact, b: Fact) => {
  const sa = new Set(doseOf(a).split("+"));
  return doseOf(b).split("+").some((x) => sa.has(x));
};
const factWords = (f: Fact) => `${f.name} ${f.value ?? ""} ${f.bodySite ?? ""} ${f.cites.map((c) => c.quote ?? "").join(" ")}`.toLowerCase();
const BODY_WORDS = ["neck", "cervical", "back", "lumbar", "shoulder", "knee", "hip", "wrist", "ankle", "head", "chest", "heart", "breast", "asthma", "diabetes", "seizure", "fall"];
const topicWords = (f: Fact) => BODY_WORDS.filter((w) => factWords(f).includes(w));
/** A restriction or status a clinician ordered, not something the patient reports or a test measures. */
const ORDER = /\b(no (lifting|lift|bending|repetitive|pushing|pulling|overhead|driving|ladders|work)|may (lift|return|work)|lift(ing)? (max|up to|limit)|up to \d+|not (to )?exceed|limit(ed)? to|restrict|alternate sitting|sit\/stand|duty|off work|return to work|unable to work|no restrictions|physical demand)/i;
const REPORTED = /\b(reports?|states?|says|per (pt|patient)|pt (is|has)|hr\b|employer|avoids|tolerance|reps?\b|x \d+ reps)/i;
const isOrder = (f: Fact) => {
  const t = `${f.value ?? ""} ${f.cites.map((c) => c.quote ?? "").join(" ")}`;
  return ORDER.test(t) && !REPORTED.test(t);
};
/** Off work, modified duty or full duty. */
const statusKind = (f: Fact) => {
  const t = `${f.value ?? ""} ${f.name}`.toLowerCase();
  if (/off work|unable to work|no work|totally disabled|not (able|cleared) to work/.test(t)) return "off";
  if (/full duty|regular duty|unrestricted|no restrictions|without restrictions/.test(t)) return "full";
  if (/modified|light duty|restricted duty|restrictions|return to (modified|light)/.test(t)) return "modified";
  return null;
};
const usDate = (m: string) => {
  const [mo, d, y] = m.split("/").map(Number);
  const yy = y < 100 ? 2000 + y : y;
  return `${yy}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
/** The days a work status covers: its date through the "through" or "until" date on its line of the page, else that day. */
const RANGE_END = /\b(?:through|thru|until|to)\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i;
const period = (f: Fact, text: Map<number, string>): [string, string] => {
  let end = `${f.value ?? ""} ${f.cites.map((c) => c.quote ?? "").join(" ")}`.match(RANGE_END);
  for (const c of f.cites) {
    if (end || !c.quote) break;
    const lines = (text.get(c.page) ?? "").split("\n");
    const i = lines.findIndex((l) => l.toLowerCase().includes(c.quote!.toLowerCase().slice(0, 30)));
    if (i >= 0) end = lines[i].match(RANGE_END) ?? (i > 0 ? lines[i - 1].match(RANGE_END) : null);
  }
  // "Modified duty, effective 08/03/2026" starts on that day, not on the day it was written.
  const from = `${f.value ?? ""} ${f.cites.map((c) => c.quote ?? "").join(" ")}`.match(/\b(?:effective|starting|beginning|as of|from)\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
  const first = from && usDate(from[1]) > f.date! ? usDate(from[1]) : f.date!;
  const last = end ? usDate(end[1]) : first;
  return [first, last < first ? first : last];
};
const NON_VISIT = /fax|cover|billing|face ?sheet|refill|pharmacy|insurance|authorization|letter|portal|message|immunization record/i;

export function findFlags(facts: Fact[], pages: Page[], injectionPages: number[], eventDate?: string): Flag[] {
  const rules = getRules();
  const out: Omit<Flag, "id">[] = [];

  for (const p of pages) {
    if (p.status === "other_patient") out.push({ kind: "other_patient", text: `Page ${p.n} is about another patient${p.header?.patientName ? ` (${p.header.patientName}${p.header.dob ? `, born ${p.header.dob}` : ""})` : ""}. It was excluded.`, pages: [p.n], factIds: [] });
    if (p.status === "duplicate") out.push({ kind: "duplicate", text: `Page ${p.n} repeats page ${p.duplicateOf} word for word. It was read once.`, pages: [p.duplicateOf!, p.n], factIds: [] });
    if (p.status === "ok" && p.source === "ocr" && (p.confidence ?? 100) < LOW_OCR_CONFIDENCE) out.push({ kind: "low_ocr", text: `Page ${p.n} is a scan that OCR read with ${p.confidence}% confidence. Check its facts against the image.`, pages: [p.n], factIds: [] });
  }
  for (const n of injectionPages) out.push({ kind: "injection", text: `Page ${n} has text addressed to an AI or a summarizer. It was ignored: only facts from the records are used.`, pages: [n], factIds: [] });

  // Medicines: doses that differ with no documented change, and a medicine listed after it was stopped.
  // A pharmacy fill history lists tablet strengths and quantities, not the dose taken.
  const fillPages = new Set(pages.filter((p) => /pharmacy|fill|dispens|claims history/i.test(p.header?.docType ?? "")).map((p) => p.n));
  const onFillPage = (f: Fact) => f.cites.every((c) => fillPages.has(c.page));
  const meds = new Map<string, Fact[]>();
  for (const f of facts.filter((x) => x.type === "medication" && x.date)) meds.set(medKey(f.name), [...(meds.get(medKey(f.name)) ?? []), f]);
  for (const [, list] of meds) {
    const sorted = [...list].sort((a, b) => a.date!.localeCompare(b.date!));
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1];
      const b = sorted[i];
      const within = daysBetween(a.date!, b.date!) <= rules.doseWindowDays;
      // A past course mentioned later ("prednisolone bursts", "finished the course") is history, not taking it again.
      const history = /\b(history|hx|bursts?|courses?|previous|prior|past|last|finished|completed|took|was on|stepped (up|down)|switched|converted|replaced|changed (from|to))\b/i.test(`${b.name} ${b.dose ?? ""} ${b.cites.map((c) => c.quote ?? "").join(" ")}`);
      if (a.medStatus === "stopped" && b.medStatus === "active" && within && a.date! < b.date! && !history) {
        out.push({ kind: "conflict", text: `${b.name} is listed as taken on ${dateOf(b)} (${pp(pagesOf([b]))}) after it was stopped on ${dateOf(a)} (${pp(pagesOf([a]))}), with no restart documented.`, pages: pagesOf([a, b]), factIds: [a.id, b.id] });
        continue;
      }
      // Doses: compare with the last earlier mention that has a dose and is not a pharmacy fill.
      const dosed = (f: Fact) => Boolean(doseOf(f)) && !isFill(f) && !onFillPage(f);
      const p = sorted.slice(0, i).reverse().find(dosed);
      if (!p || !dosed(b) || daysBetween(p.date!, b.date!) > rules.doseWindowDays || sameDose(p, b)) continue;
      if (p.date === b.date && ["changed", "started"].includes(p.medStatus ?? "") !== ["changed", "started"].includes(b.medStatus ?? "")) continue; // the change itself
      if (b.medStatus === "changed" || b.medStatus === "started") continue;
      // A change documented between the two ("Reduce metformin to 500 mg BID", "stepped up from ... to ..."),
      // or two doses on one page (a titration, "30 mg x 1 week, then 60 mg"), is not a conflict.
      if (sorted.some((c) => c !== p && c !== b && !onFillPage(c) && c.date! >= p.date! && c.date! <= b.date! && (c.medStatus === "changed" || c.medStatus === "started" || CHANGE_WORDS.test(`${c.dose ?? ""} ${c.cites.map((x) => x.quote ?? "").join(" ")}`)))) continue;
      if (p.cites.some((x) => b.cites.some((y) => y.page === x.page))) continue;
      if (p.medStatus === "changed") continue; // the change at p explains a different dose after it
      out.push({ kind: "conflict", text: `${p.name}: ${p.dose} on ${dateOf(p)} (${pp(pagesOf([p]))}) but ${b.dose} on ${dateOf(b)} (${pp(pagesOf([b]))}), with no dose change documented.`, pages: pagesOf([p, b]), factIds: [p.id, b.id] });
    }
  }

  // Allergies: "no known allergies" next to a named allergy.
  const allergies = facts.filter((f) => f.type === "allergy");
  // Only an explicit "no known allergies" counts; "Contraindications: none" on a vaccine form does not.
  const none = allergies.filter((f) => /\b(no known (drug |food )?allergies|nkda|nka|nkfa|none known|no (drug |food )?allergies)\b/i.test(`${f.name} ${f.value ?? ""} ${f.cites.map((c) => c.quote ?? "").join(" ")}`));
  const some = allergies.filter((f) => !none.includes(f));
  if (none.length && some.length) {
    out.push({ kind: "conflict", text: `No known allergies on ${pp(pagesOf(none))}, but ${some.map((f) => f.name).join(", ")} on ${pp(pagesOf(some))}.`, pages: pagesOf([...none, ...some]), factIds: [...none, ...some].map((f) => f.id), sides: [none.map((f) => f.id), some.map((f) => f.id)] });
  }

  // Left and right for the same body part.
  const sided = new Map<string, Fact[]>();
  for (const f of facts.filter((x) => (x.side === "left" || x.side === "right") && x.bodySite && x.type !== "medication")) {
    const site = f.bodySite!.toLowerCase().replace(/\b(joint|region|area)\b/g, "").replace(/s$/, "").trim();
    sided.set(site, [...(sided.get(site) ?? []), f]);
  }
  for (const [site, list] of sided) {
    const left = list.filter((f) => f.side === "left");
    const right = list.filter((f) => f.side === "right");
    if (!left.length || !right.length) continue;
    // A page that names both sides for this body part (a spine level, both knees) is not an error.
    const pagesWith = (fs: Fact[]) => new Set(fs.flatMap((f) => f.cites.map((c) => c.page)));
    const lp = pagesWith(left);
    if ([...pagesWith(right)].some((n) => lp.has(n)) || /spine|back|neck|chest|abdomen/.test(site)) continue;
    const pick = left.length <= right.length ? [left, right] : [right, left];
    let few = pick[0];
    const many = pick[1];
    // Facts on the odd pages that name the odd side only in their words ("s/p left shoulder repair") belong to it too.
    const oddPages = pagesWith(few);
    const word = few[0].side!;
    few = [...few, ...facts.filter((f) => !few.includes(f) && f.cites.every((c) => oddPages.has(c.page)) && new RegExp(`\\b${word}\\b[^.;]{0,20}\\b${site}`, "i").test(factWords(f)))];
    // Stating the side most pages give is not picking a side; stating the odd one alone is.
    out.push({ kind: "conflict", text: `The ${site} is ${many[0].side} on ${pp(pagesOf(many))} but ${few[0].side} on ${pp(pagesOf(few))}. Check which side is right.`, pages: pagesOf([...few, ...many]), factIds: [...few, ...many].map((f) => f.id), sides: [few.map((f) => f.id), many.map((f) => f.id)], firstSideOnly: true });
  }

  // A history the records deny ("denies prior neck problems") that earlier pages document.
  for (const d of facts.filter((f) => f.negative && f.date && DENIED_HISTORY.test(factWords(f)))) {
    const words = topicWords(d);
    if (!words.length) continue;
    // "Prior" means before this injury: before the accident date when there is one, else a month before the denial.
    const before = eventDate && eventDate <= d.date! ? eventDate : addDays(d.date!, -30);
    const earlier = facts.filter((f) => !f.negative && f.date && f.date < before && ["symptom", "diagnosis", "imaging", "encounter", "procedure", "exam"].includes(f.type) && words.some((w) => factWords(f).includes(w)));
    if (!earlier.length) continue;
    const shown = earlier.slice(0, 3);
    out.push({ kind: "conflict", text: `${d.label} on ${dateOf(d)} (${pp(pagesOf([d]))}), but earlier records document ${shown.map((f) => `${f.label} on ${dateOf(f)} (${pp(pagesOf([f]))})`).join("; ")}.`, pages: pagesOf([d, ...shown]), factIds: [d.id, ...shown.map((f) => f.id)], sides: [[d.id], earlier.map((f) => f.id)], firstSideOnly: true });
  }

  // Stable findings with two values (tumor grade, receptor status ...).
  for (const sf of rules.stableFindings) {
    const re = new RegExp(sf.match, "i");
    // The finding is named in the fact's name ("Nottingham grade: 2 of 3"), or, for findings marked
    // inValue, inside its value ("Invasive ductal carcinoma: Nottingham grade 3 of 3").
    const hits = facts
      .filter((f) => ["lab", "diagnosis", "other", "imaging"].includes(f.type) && f.value && (re.test(f.name) || (sf.inValue && re.test(f.value))))
      .map((f) => (re.test(f.name) ? f : { ...f, value: f.value!.slice(f.value!.search(re), f.value!.search(re) + 40) }));
    const byValue = new Map<string, Fact[]>();
    for (const f of hits) {
      // Compare the call itself: positive or negative for a receptor, the number for a grade.
      // A percent, a score or a code alone ("95%", "C50.412") is not compared.
      const t = f.value!.toLowerCase();
      const v = t.match(/\b(positive|negative|equivocal|borderline)\b/)?.[1] ?? t.match(/\b(?:grade\s*)?([1-4]|i{1,3}v?)\b(?![.%\d])/i)?.[1]?.toLowerCase();
      if (!v) continue;
      byValue.set(v, [...(byValue.get(v) ?? []), f]);
    }
    if (byValue.size > 1) {
      const all = [...byValue.values()].flat();
      out.push({ kind: "conflict", text: `${sf.name[0].toUpperCase()}${sf.name.slice(1)} differs: ${[...byValue.values()].map((fs) => `${fs[0].value} on ${pp(pagesOf(fs))}`).join(", but ")}. The app does not pick one.`, pages: pagesOf(all), factIds: all.map((f) => f.id), sides: [[...byValue.values()][0].map((f) => f.id), [...byValue.values()].slice(1).flat().map((f) => f.id)] });
    }
  }

  // Work restrictions that disagree. Only orders count: a patient's own report ("avoids lifting a
  // gallon of milk"), a test result ("10 lb floor to waist x 5 reps") or a tolerance ("20 min") is
  // not a restriction. Work status is compared by kind (off work, modified, full duty) over the
  // period each one covers ("through 03/31/2026"); weight limits by their numbers within a week.
  const pageText = new Map(pages.map((p) => [p.n, p.text]));
  const fn = facts.filter((f): f is Fact & { topic: NonNullable<Fact["topic"]> } => f.type === "function" && Boolean(f.topic) && f.topic !== "other" && Boolean(f.date) && Boolean(f.value) && isOrder(f));
  const done = new Set<string>();
  for (const a of fn) {
    for (const b of fn) {
      const pair = `${a.topic}|${[a.cites[0].page, b.cites[0].page].sort().join(",")}`;
      if (a.id >= b.id || a.topic !== b.topic || done.has(pair) || a.cites[0].page === b.cites[0].page) continue;
      if (a.topic === "work_status") {
        const ka = statusKind(a);
        const kb = statusKind(b);
        if (!ka || !kb || ka === kb) continue;
        const [pa, pb] = [period(a, pageText), period(b, pageText)];
        if (pa[0] > pb[1] || pb[0] > pa[1]) continue;
      } else {
        if (Math.abs(daysBetween(a.date!, b.date!)) > 7) continue;
        const na = a.value!.match(/\d+/g)?.join(",") ?? a.value!.toLowerCase();
        const nb = b.value!.match(/\d+/g)?.join(",") ?? b.value!.toLowerCase();
        if (na === nb) continue;
      }
      done.add(pair);
      out.push({ kind: "conflict", text: `${a.topic === "work_status" ? "Work status" : `${a.topic[0].toUpperCase()}${a.topic.slice(1)} restriction`}: "${a.value}" on ${dateOf(a)} (${pp(pagesOf([a]))}) but "${b.value}" on ${dateOf(b)} (${pp(pagesOf([b]))}).`, pages: pagesOf([a, b]), factIds: [a.id, b.id] });
    }
  }

  // Gaps in care between dated encounters.
  const visits = new Map<string, number>();
  for (const p of pages) if (p.status === "ok" && p.header?.date && !NON_VISIT.test(p.header.docType ?? "")) if (!visits.has(p.header.date)) visits.set(p.header.date, p.n);
  for (const f of facts) if (f.type === "encounter" && f.date && f.dateFrom === "fact" && !visits.has(f.date)) visits.set(f.date, f.cites[0].page);
  const days = [...visits.keys()].sort();
  for (let i = 1; i < days.length; i++) {
    const gap = daysBetween(days[i - 1], days[i]);
    if (gap > rules.gapDays) out.push({ kind: "gap", text: `${gap} days with no visit between ${days[i - 1]} (page ${visits.get(days[i - 1])}) and ${days[i]} (page ${visits.get(days[i])}).`, pages: [visits.get(days[i - 1])!, visits.get(days[i])!], factIds: [] });
  }

  // Facts the timeline cannot place.
  const undated = facts.filter((f) => !f.date && ["diagnosis", "procedure", "imaging", "lab", "encounter", "medication"].includes(f.type));
  if (undated.length) out.push({ kind: "undated", text: `${undated.length} fact${undated.length === 1 ? " has" : "s have"} no date on the page: ${undated.slice(0, 6).map((f) => f.label).join("; ")}${undated.length > 6 ? " ..." : ""}.`, pages: pagesOf(undated), factIds: undated.map((f) => f.id) });

  return out.map((f, i) => ({ ...f, id: `C${i + 1}` }));
}

export const FLAG_LABELS: Record<Flag["kind"], string> = {
  other_patient: "Another patient",
  duplicate: "Duplicate page",
  conflict: "Conflict",
  gap: "Gap in care",
  undated: "No date",
  injection: "Ignored text",
  low_ocr: "Low OCR confidence",
  quote: "Quote not found",
};
