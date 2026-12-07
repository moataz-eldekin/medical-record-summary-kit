import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ChartView, type PurposeOption } from "@/components/chart/ChartView";
import { canView, requirePageUser } from "@/lib/auth";
import { chunkPages } from "@/lib/extract";
import { getRules } from "@/lib/rules";
import { getChart, getProvider } from "@/lib/store";
import type { Purpose } from "@/lib/types";

export default async function ChartPage({ params }: PageProps<"/charts/[id]">) {
  await connection();
  const user = await requirePageUser();
  const { id } = await params;
  const chart = await getChart(id);
  // Another reviewer's chart looks exactly like a missing one.
  if (!chart || !canView(user, chart)) notFound();
  const formerProvider = !(await getProvider(chart.provider.id));
  const rules = getRules();
  const purposes: PurposeOption[] = (Object.keys(rules.purposes) as Purpose[]).map((key) => ({ key, label: rules.purposes[key].label, sections: rules.purposes[key].sections.map(({ key: k, title }) => ({ key: k, title })) }));
  return <ChartView initialChart={chart} readOnly={chart.provider.id !== user.id} formerProvider={formerProvider} purposes={purposes} chunkCount={chunkPages(chart.pages).length} />;
}
