import Link from "next/link";
import { connection } from "next/server";
import { ArrowRight, FileStack, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeading } from "@/components/ui/Card";
import { requirePageUser } from "@/lib/auth";
import { blockingIssues } from "@/lib/issues";
import { chartStatus, formatDay, STATUS_LABELS } from "@/lib/format";
import { purposeLabel } from "@/lib/rules";
import { listCharts, listProviders } from "@/lib/store";
import type { Chart } from "@/lib/types";

export default async function HomePage() {
  await connection();
  const user = await requirePageUser();
  const isAdmin = user.role === "admin";
  const all = await listCharts();
  // Reviewers see only their own charts; the admin sees everyone's (read only).
  const charts = isAdmin ? all : all.filter((c) => c.provider.id === user.id);
  const activeIds = new Set((await listProviders()).map((p) => p.id));

  return (
    <div className="flex flex-col">
      <section className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-6 pt-10 pb-12 md:flex-row md:items-end md:justify-between">
        <PageHeading before={isAdmin ? "All record" : "Record"} highlight="summaries">
          Upload a patient&apos;s records, scanned or not. Every fact is pulled out with the page it is on, plain code flags conflicts, gaps and pages about another patient, and the summary cites a page for every sentence. You review it before anyone uses it.
        </PageHeading>
        {isAdmin ? null : <ButtonLink href="/charts/new">New chart</ButtonLink>}
      </section>

      <section className="bg-cream">
        <div className="mx-auto w-full max-w-[1200px] px-6 py-12">
          {charts.length === 0 ? <EmptyState isAdmin={isAdmin} /> : <ChartList charts={charts} activeIds={activeIds} />}
        </div>
      </section>
    </div>
  );
}

function ChartList({ charts, activeIds }: { charts: Chart[]; activeIds: Set<string> }) {
  return (
    <ul className="flex flex-col gap-3" aria-label="Charts">
      {charts.map((c) => {
        const status = chartStatus(c);
        const problems = c.draft.result ? blockingIssues(c.draft.result.issues).length : 0;
        const conflicts = c.facts?.flags.filter((f) => f.kind === "conflict").length ?? 0;
        const excluded = c.pages.filter((p) => p.status === "other_patient").length;
        return (
          <li key={c.id}>
            <Link
              href={`/charts/${c.id}`}
              className="group grid grid-cols-1 gap-3 rounded-[16px] border border-fog bg-paper p-5 hover:border-silver md:grid-cols-[1.4fr_1fr_1.6fr_auto] md:items-center md:gap-6 md:px-6"
            >
              <div className="flex flex-col gap-1">
                <span className="text-[16px] font-medium">{c.patient.name}</span>
                <span className="text-[14px] text-graphite">
                  {c.title} · {c.pages.length} pages{c.patient.dob ? ` · born ${formatDay(c.patient.dob)}` : ""}
                </span>
              </div>
              <div className="flex flex-col gap-1 text-[14px]">
                <span>{c.provider.name}</span>
                <span className="text-graphite">{activeIds.has(c.provider.id) ? c.provider.specialty : "Former reviewer"}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={status === "approved" ? "fog" : "outline"}>{STATUS_LABELS[status]}</Badge>
                <Badge tone="outline">{purposeLabel(c.purpose)}</Badge>
                {c.facts?.facts.length ? <Badge tone="outline">{c.facts.facts.length} facts</Badge> : null}
                {conflicts ? <Badge tone="sky">{conflicts} conflict{conflicts === 1 ? "" : "s"}</Badge> : null}
                {excluded ? <Badge tone="sky">{excluded} page{excluded === 1 ? "" : "s"} excluded</Badge> : null}
                {problems && status === "review" ? (
                  <Badge tone="sky">
                    <TriangleAlert aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
                    {problems} to check
                  </Badge>
                ) : null}
                {c.demo ? <Badge>Demo</Badge> : null}
              </div>
              <ArrowRight aria-hidden className="hidden h-5 w-5 text-graphite transition group-hover:translate-x-0.5 md:block" strokeWidth={1.5} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function EmptyState({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-[16px] bg-paper px-6 py-16 text-center">
      <FileStack aria-hidden className="h-8 w-8 text-graphite" strokeWidth={1.5} />
      <h2 className="text-[24px] font-medium tracking-[-0.02em]">No charts yet</h2>
      {isAdmin ? null : (
        <>
          <p className="max-w-md text-graphite">Start with one of the sample charts, or upload a patient&apos;s records of your own.</p>
          <ButtonLink href="/charts/new">Summarize your first chart</ButtonLink>
        </>
      )}
    </div>
  );
}
