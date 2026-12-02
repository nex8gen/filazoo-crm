import { useId } from "react";
import Link from "next/link";
import type { OwnerHomeReport } from "@/lib/ai/owner-home-report";

type ReportSection = OwnerHomeReport["sections"][number];
type TableSection = Extract<ReportSection, { kind: "table" }>;

function RecordLabel({ text, href }: { text: string; href?: string }) {
  return href ? <Link href={href} prefetch={false}>{text}</Link> : text;
}

function ReportTable({ section }: { section: TableSection }) {
  const caption = useId();
  const minWidth = section.columns.length > 3 ? `${section.columns.length * 5.5}rem` : undefined;
  return <div className="home-owner-report-table" role="region" aria-labelledby={caption} tabIndex={0}>
    <table style={{ minWidth }}>
      <caption id={caption}>{section.title}</caption>
      <thead>
        <tr>{section.columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr>
      </thead>
      <tbody>
        {section.rows.map((row, rowIndex) => <tr key={rowIndex}>
          {row.map((cell, columnIndex) => {
            const value = typeof cell === "string" ? cell : <RecordLabel {...cell} />;
            return columnIndex === 0
              ? <th key={columnIndex} scope="row">{value}</th>
              : <td key={columnIndex}>{value}</td>;
          })}
        </tr>)}
      </tbody>
    </table>
  </div>;
}

function ReportSectionContent({ section }: { section: Exclude<ReportSection, TableSection> }) {
  if (section.kind === "text") return <p className="home-owner-report-detail">{section.text}</p>;
  if (section.kind === "metrics") return <dl className="home-owner-report-metrics">
    {section.items.map((item, index) => <div key={index}>
      <dt>{item.label}</dt>
      <dd>{item.value}{item.detail ? <span>{item.detail}</span> : null}</dd>
    </div>)}
  </dl>;

  const List = section.ordered ? "ol" : "ul";
  return <List className="home-owner-report-list" role={section.ordered ? undefined : "list"}>
    {section.items.map((item, index) => <li key={index}>
      <strong><RecordLabel text={item.title} href={item.href} /></strong>
      <p className="home-owner-report-detail">{item.detail}</p>
    </li>)}
  </List>;
}

export function HomeOwnerReport({ report }: { report: OwnerHomeReport }) {
  return <div className="home-owner-report" data-no-translate>
    <div className="home-owner-report-intro">
      {report.period ? <p className="home-owner-report-period">{report.period}</p> : null}
      <p className="home-owner-report-summary">{report.summary}</p>
    </div>
    {report.sections.map((section, index) => section.kind === "table"
      ? <ReportTable key={index} section={section} />
      : <div className="home-owner-report-section" key={index}>
        <h4>{section.title}</h4>
        <ReportSectionContent section={section} />
      </div>)}
    {report.coverage ? <p className="home-owner-report-coverage">{report.coverage}</p> : null}
  </div>;
}
