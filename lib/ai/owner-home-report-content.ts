import type { AppLanguage } from "../app-language.ts";
import type { OwnerHomeReport } from "./owner-home-report.ts";

export function ownerHomeReportMarkdown(report: OwnerHomeReport, language: AppLanguage) {
  const escaped = (value: string) => value.replace(/[\\`*_{}\[\]<>|~]/g, "\\$&").replace(/\s*\n\s*/g, " ");
  const link = (text: string, href?: string) => href ? `[${escaped(text)}](<${href}>)` : escaped(text);
  const sections = report.sections.map(section => {
    const body = section.kind === "table" ? [
      `| ${section.columns.map(escaped).join(" | ")} |`, `| ${section.columns.map(() => "---").join(" | ")} |`,
      ...section.rows.map(row => `| ${row.map(cell => typeof cell === "string" ? escaped(cell) : link(cell.text, cell.href)).join(" | ")} |`),
    ].join("\n") : section.kind === "list" ? section.items.map((item, index) => `${section.ordered ? `${index + 1}.` : "-"} **${link(item.title, item.href)}** · ${escaped(item.detail)}`).join("\n")
      : section.kind === "metrics" ? section.items.map(item => `- **${escaped(item.label)}** · ${escaped(item.value)}${item.detail ? ` · ${escaped(item.detail)}` : ""}`).join("\n")
        : escaped(section.text);
    return `## ${escaped(section.title)}\n\n${body}`;
  });
  return [escaped(report.summary), report.period && escaped(report.period), ...sections,
    report.coverage && `**${language === "zh-CN" ? "数据范围" : "Data coverage"}** · ${escaped(report.coverage)}`].filter(Boolean).join("\n\n");
}
