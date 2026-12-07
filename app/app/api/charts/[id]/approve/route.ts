import { NextResponse } from "next/server";
import { requireChartAccess } from "@/lib/auth";
import { blockingIssues } from "@/lib/issues";
import { errorResponse, readJsonBody } from "@/lib/http";
import { updateChart } from "@/lib/store";

/**
 * POST /api/charts/[id]/approve: the reviewer marks the summary reviewed. With open check
 * problems or flags, {acknowledge: true} is required (the reviewer confirms they read them).
 * DELETE takes the mark back.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/charts/[id]/approve">) {
  const access = await requireChartAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const draft = access.chart.draft.result;
  if (!draft || access.chart.draft.status === "running") return errorResponse({ title: "Nothing to review", message: "There is no summary yet." }, 409);
  const open = blockingIssues(draft.issues).length;
  const body = await readJsonBody(request);
  if (open && body?.acknowledge !== true) {
    return errorResponse({ title: "Read the flagged items", message: `${open} item${open === 1 ? " needs" : "s need"} your review. Read them, fix or accept them, then mark the summary reviewed.` });
  }
  const chart = await updateChart(access.chart.id, (c) => {
    c.approved = { by: `${access.user.name}${c.provider.credentials && c.provider.credentials !== "Other" ? `, ${c.provider.credentials}` : ""}`, at: new Date().toISOString(), acknowledgedIssues: open };
  });
  return NextResponse.json({ chart });
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/charts/[id]/approve">) {
  const access = await requireChartAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const chart = await updateChart(access.chart.id, (c) => {
    c.approved = undefined;
  });
  return NextResponse.json({ chart });
}
