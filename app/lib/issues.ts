import type { Issue } from "./types";

/** Issues the reviewer must read before marking the summary reviewed. `cited` is informational. */
export function blockingIssues(issues: Issue[]): Issue[] {
  return issues.filter((i) => i.check !== "cited");
}

/** Issues a rewrite can fix (the rest are in the records themselves). */
export function rewritableIssues(issues: Issue[]): Issue[] {
  return blockingIssues(issues).filter((i) => !i.noRewrite);
}
