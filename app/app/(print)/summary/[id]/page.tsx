import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PrintBar } from "@/components/chart/PrintBar";
import { canView, requirePageUser } from "@/lib/auth";
import { getClinic } from "@/lib/clinic";
import { pageList } from "@/lib/facts";
import { FLAG_LABELS } from "@/lib/flags";
import { formatDay, longDay } from "@/lib/format";
import { getRules, purposeLabel, sectionTitles } from "@/lib/rules";
import { getChart } from "@/lib/store";
import type { Chart, Fact } from "@/lib/types";
import { LocalDay } from "@/components/LocalDay";

/**
 * The summary, print-ready (Print, or Save as PDF in the print dialog): the summary with a
 * page citation after every sentence, the flags plain code found, and the full timeline.
 * A summary not yet reviewed carries a draft banner.
 */
export default async function SummaryPage({ params }: PageProps<"/summary/[id]">) {
  await connection();
  const user = await requirePageUser();
  const { id } = await params;
  const chart = await getChart(id);
  if (!chart || !canView(user, chart) || !chart.draft.result) notFound();
  const d = chart.draft.result;
  const clinic = getClinic();
  const facts = chart.facts?.facts ?? [];
  const flags = chart.facts?.flags ?? [];
  const byId = new Map(facts.map((f) => [f.id, f]));
  const titles = sectionTitles(d.purpose);
  const flagKeys = new Set(getRules().purposes[d.purpose].sections.filter((x) => x.list === "flags").map((x) => x.key));
  const cite = (ids: string[]) => {
    const pages = [...new Set(ids.flatMap((i) => byId.get(i)?.cites.map((c) => c.page) ?? []))].sort((a, b) => a - b);
    return `(${pages.length === 1 ? "p." : "pp."} ${pages.join(", ")})`;
  };
  const dated = facts.map((f) => f.date).filter((x): x is string => Boolean(x)).sort();
  const plain = plainText(chart, titles, cite);

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-6 px-6 py-10 font-serif print:max-w-none print:px-0 print:py-0">
      <PrintBar text={plain} approved={Boolean(chart.approved)} backHref={`/charts/${chart.id}`} />
      {!chart.approved ? <p className="rounded-[16px] border border-ink p-4 font-sans text-[15px] font-medium">Draft: not reviewed yet. Do not use this summary.</p> : null}

      <section className="flex flex-col gap-3 font-sans">
        <div className="flex flex-col text-[13px] text-graphite">
          <span className="font-medium text-ink">{clinic.name}</span>
          {[clinic.address, clinic.phone ? `Phone ${clinic.phone}` : null].filter(Boolean).join(" · ")}
        </div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em]">Medical record summary</h1>
        <dl className="grid grid-cols-[160px_1fr] gap-y-1 text-[14px]">
          <dt className="text-graphite">Patient</dt>
          <dd>
            {chart.patient.name}
            {chart.patient.dob ? `, born ${longDay(chart.patient.dob)}` : ""}
            {chart.patient.sex ? `, ${chart.patient.sex}` : ""}
          </dd>
          <dt className="text-graphite">Records</dt>
          <dd>
            {chart.title}: {chart.pages.length} pages{dated.length ? `, ${longDay(dated[0])} to ${longDay(dated[dated.length - 1])}` : ""}
            {chart.pages.some((p) => p.status === "other_patient") ? `; ${chart.pages.filter((p) => p.status === "other_patient").length} page(s) about another patient excluded` : ""}
          </dd>
          {chart.eventDate ? (
            <>
              <dt className="text-graphite">Event date</dt>
              <dd>{longDay(chart.eventDate)}</dd>
            </>
          ) : null}
          <dt className="text-graphite">Written for</dt>
          <dd>{purposeLabel(d.purpose)}</dd>
          <dt className="text-graphite">Reviewed by</dt>
          <dd>{chart.approved ? (
            <>
              {chart.approved.by}, <LocalDay iso={chart.approved.at} />
            </>
          ) : (
            "Not reviewed yet"
          )}</dd>
        </dl>
      </section>

      <section className="flex flex-col gap-4 border-t border-ink pt-6 text-[16px] leading-relaxed">
        {d.sections
          // The flags list prints once, in "Found in the records" below.
          .filter((s) => s.sentences.length && !flagKeys.has(s.key))
          .map((s) => (
            <div key={s.key} className="flex flex-col gap-1">
              <h2 className="font-sans text-[13px] font-semibold tracking-[0.04em] uppercase">{titles[s.key] ?? s.key}</h2>
              {s.by === "code" ? (
                <ul className="list-disc pl-5">
                  {s.sentences.map((x) => (
                    <li key={x.id}>
                      {x.text} <span className="font-sans text-[12px] text-graphite">{cite(x.facts)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>
                  {s.sentences.map((x) => (
                    <span key={x.id}>
                      {x.text} <span className="font-sans text-[12px] text-graphite">{cite(x.facts)}</span>{" "}
                    </span>
                  ))}
                </p>
              )}
            </div>
          ))}
      </section>

      {flags.length ? (
        <section className="flex flex-col gap-3 border-t border-ink pt-6 font-sans">
          <h2 className="text-[20px] font-medium tracking-[-0.02em]">Found in the records</h2>
          <p className="text-[13px] text-graphite">Flagged by plain code. Where the records disagree, both are shown; the app does not pick one.</p>
          <ul className="flex flex-col gap-1.5 text-[14px]">
            {flags.map((f) => (
              <li key={f.id}>
                <span className="font-semibold">{f.id} {FLAG_LABELS[f.kind]}:</span> {f.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-3 border-t border-ink pt-6 font-sans break-before-page print:border-0 print:pt-0">
        <h2 className="text-[20px] font-medium tracking-[-0.02em]">Timeline: every fact, with its pages</h2>
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="border-b border-ink text-left">
              <th className="py-1.5 pr-3 font-semibold">Date</th>
              <th className="py-1.5 pr-3 font-semibold">Fact</th>
              <th className="py-1.5 font-semibold">Pages</th>
            </tr>
          </thead>
          <tbody>
            {facts.map((f: Fact) => (
              <tr key={f.id} className="border-b border-fog align-top break-inside-avoid">
                <td className="py-1 pr-3 whitespace-nowrap">{f.date ? `${formatDay(f.date)}${f.dateFrom === "page" ? "*" : ""}` : "No date"}</td>
                <td className="py-1 pr-3">{f.label}</td>
                <td className="py-1 whitespace-nowrap">{pageList(f)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-[11px] text-graphite">* No date of its own: the date of service of the page it is on.</p>
      </section>

      <footer className="border-t border-fog pt-3 font-sans text-[12px] text-graphite">
        Drafted with Sully from the facts on the pages; every sentence cites the pages it states. {chart.approved ? `Reviewed by ${chart.approved.by}.` : ""} Not medical or legal advice.
      </footer>
    </div>
  );
}

function plainText(chart: Chart, titles: Record<string, string>, cite: (ids: string[]) => string): string {
  const d = chart.draft.result!;
  const out = [`Medical record summary: ${chart.patient.name}`, ""];
  for (const s of d.sections.filter((x) => x.sentences.length)) {
    out.push((titles[s.key] ?? s.key).toUpperCase(), s.sentences.map((x) => `${x.text} ${cite(x.facts)}`).join(" "), "");
  }
  for (const f of chart.facts?.flags ?? []) out.push(`${f.id} ${FLAG_LABELS[f.kind]}: ${f.text}`);
  return out.join("\n").trim();
}
