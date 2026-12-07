/** Loads config/summary-rules.json: gap days, stable findings, and the summary sections per purpose. */
import { readFileSync } from "node:fs";
import { RULES_FILE } from "./config";
import type { Purpose } from "./types";

export type RequiredKind = "diagnosis" | "allergy" | "procedure" | "imaging" | "medication" | "medication_change" | "abnormal_lab" | "hospital_encounter" | "encounter" | "function";
export type ListKind = "diagnoses" | "medications" | "allergies" | "results" | "treatment" | "work" | "flags";
/** A section M1 writes (rule, maxSentences) or a list plain code builds from the facts (list). */
export type SectionRule = { key: string; title: string; rule?: string; maxSentences?: number; list?: ListKind };
export type PurposeRules = { label: string; reader: string; required: RequiredKind[]; sections: SectionRule[] };
export type Rules = {
  gapDays: number;
  doseWindowDays: number;
  stableFindings: Array<{ name: string; match: string; inValue?: boolean }>;
  /** Results the results list always shows, normal or not (receptor status, recurrence score, EF ...). */
  keyResults?: string;
  purposes: Record<Purpose, PurposeRules>;
};

let cached: { at: number; rules: Rules } | undefined;

export function getRules(): Rules {
  // Re-read at most every 5 seconds, so edits to the file apply without a restart.
  if (cached && Date.now() - cached.at < 5000) return cached.rules;
  const raw = JSON.parse(readFileSync(RULES_FILE, "utf8"));
  const rules: Rules = { gapDays: raw.gapDays ?? 90, doseWindowDays: raw.doseWindowDays ?? 120, stableFindings: raw.stableFindings ?? [], keyResults: raw.keyResults, purposes: raw.purposes };
  cached = { at: Date.now(), rules };
  return rules;
}

export function purposeLabel(p: Purpose): string {
  return getRules().purposes[p]?.label ?? p;
}

export function sectionTitles(p: Purpose): Record<string, string> {
  return Object.fromEntries(getRules().purposes[p].sections.map((s) => [s.key, s.title]));
}
