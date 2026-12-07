import { NextResponse } from "next/server";
import { requireChartAccess } from "@/lib/auth";
import { errorResponse, readJsonBody } from "@/lib/http";
import { recheck } from "@/lib/pipeline";
import { updateChart } from "@/lib/store";

/**
 * PATCH /api/charts/[id]/summary: the reviewer edits or removes sentences.
 *   {edits: [{id, text}], remove: [id]}
 * The checks run again (plain code, free) and any review mark is cleared.
 */
export async function PATCH(request: Request, ctx: RouteContext<"/api/charts/[id]/summary">) {
  const access = await requireChartAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const draft = access.chart.draft.result;
  if (!draft || access.chart.draft.status === "running") return errorResponse({ title: "Nothing to edit", message: "There is no summary yet." }, 409);
  const body = await readJsonBody(request);
  const edits = Array.isArray(body?.edits) ? (body.edits as Array<{ id?: unknown; text?: unknown }>) : [];
  const remove = new Set(Array.isArray(body?.remove) ? (body.remove as unknown[]).map(String) : []);
  const map = new Map(edits.map((e) => [String(e.id), String(e.text ?? "").replace(/\s+/g, " ").trim().slice(0, 800)]));
  for (const [id, text] of map) if (!text) return errorResponse({ title: "Empty sentence", message: `Sentence ${id} is empty. Remove it instead.` });
  const sections = draft.sections.map((s) => ({
    ...s,
    sentences: s.sentences.filter((x) => !remove.has(x.id)).map((x) => (map.has(x.id) && map.get(x.id) !== x.text ? { ...x, text: map.get(x.id)!, edited: true } : x)),
  }));
  const chart = await updateChart(access.chart.id, (c) => {
    c.draft.result = recheck(c, sections);
    c.approved = undefined;
  });
  return NextResponse.json({ chart });
}
