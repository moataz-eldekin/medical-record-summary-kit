import { after, NextResponse } from "next/server";
import { requireChartAccess } from "@/lib/auth";
import { errorResponse, readJsonBody } from "@/lib/http";
import { claimRun, runSummary } from "@/lib/pipeline";
import { getChart } from "@/lib/store";

export const maxDuration = 300;

/**
 * POST /api/charts/[id]/summarize: read the pages (Text to JSON, once per chunk of pages),
 * build the facts, timeline and flags (plain code), and write the summary (M1).
 *   {purpose?: "care" | "review"}   write it for another reader; the facts are reused, so only M1 is paid
 * Returns at once; the page polls GET /api/charts/[id]. Owner only. A second request while one is running gets 409.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/charts/[id]/summarize">) {
  const access = await requireChartAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const body = (await readJsonBody(request)) ?? {};
  const purpose = body.purpose === "review" || body.purpose === "care" ? body.purpose : undefined;
  if (!(await claimRun(access.chart.id, purpose))) return errorResponse({ title: "Already running", message: "This chart is already being read." }, 409);
  after(() => runSummary(access.chart.id));
  return NextResponse.json({ chart: await getChart(access.chart.id) });
}
