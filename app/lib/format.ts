import { blockingIssues } from "./issues";
import type { Chart } from "./types";

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "2026-08-14" -> "Aug 14, 2026" (no time zone shift). */
export function formatDay(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return day;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** "2026-08-14" -> "August 14, 2026". */
export function longDay(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return day;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export type ChartStatus = "new" | "working" | "review" | "ready" | "approved" | "error";

export function chartStatus(c: Pick<Chart, "draft" | "approved">): ChartStatus {
  if (c.draft.status === "running") return "working";
  if (c.draft.status === "error") return "error";
  const r = c.draft.result;
  if (!r) return "new";
  if (c.approved) return "approved";
  return blockingIssues(r.issues).length ? "review" : "ready";
}

export const STATUS_LABELS: Record<ChartStatus, string> = {
  new: "Not read yet",
  working: "Working",
  review: "Summary needs review",
  ready: "Summary ready to review",
  approved: "Reviewed",
  error: "Needs attention",
};
