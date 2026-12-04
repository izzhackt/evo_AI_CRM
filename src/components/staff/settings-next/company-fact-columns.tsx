import { StatusBadge, type DataTableColumn } from "@/components/kit";
import { CompanyFactVerifyButton } from "@/components/staff/settings/CompanyFactForm";
import { Button } from "@/components/ui/button";
import { companyFactDateLabel, type CompanyFact } from "@/lib/ai-agents/company-facts";
import {
  COMPANY_FACT_AUDIENCE_WORD,
  COMPANY_FACT_SOURCE_WORD,
  companyFactTopicTitle,
  companyFactWords,
} from "@/lib/v3/wording";

export function unavailableLine(status: "not_ready" | "denied" | "unavailable"): string {
  return status === "denied" ? companyFactWords.denied : status === "not_ready" ? companyFactWords.notReady : companyFactWords.unavailable;
}

export function buildColumns(canEdit: boolean, onEdit: (fact: CompanyFact) => void): DataTableColumn<CompanyFact>[] {
  const columns: DataTableColumn<CompanyFact>[] = [
    {
      id: "topic", accessorFn: (fact) => `${companyFactTopicTitle(fact.topic)} ${fact.topic} ${COMPANY_FACT_AUDIENCE_WORD[fact.audience] ?? ""}`, header: companyFactWords.topic, meta: { mobile: "title" }, enableHiding: false,
      cell: ({ row }) => (
        <span className="block min-w-52 md:max-w-64">
          <span className="block font-medium text-fg [overflow-wrap:anywhere]">{companyFactTopicTitle(row.original.topic)}</span>
          <span className="block t-meta text-fg-3 [overflow-wrap:anywhere] md:truncate md:[contain:inline-size]" title={row.original.topic}>{row.original.topic}</span>
          <span className="flex flex-wrap gap-1">
            <StatusBadge tone={row.original.audience === "client" ? "info" : "neutral"} label={COMPANY_FACT_AUDIENCE_WORD[row.original.audience] ?? ""} className="mt-1" />
            {row.original.status === "retired" ? <StatusBadge tone="neutral" label={companyFactWords.retiredBadge} className="mt-1" /> : null}
          </span>
        </span>
      ),
    },
    {
      id: "statement", accessorFn: (fact) => `${fact.statementRu} ${fact.statementKy ?? ""} ${fact.statementEn ?? ""}`, header: companyFactWords.statement,
      cell: ({ row }) => (
        <span className="block min-w-36 max-w-prose">
          <span className="line-clamp-4 t-body-compact text-fg [overflow-wrap:anywhere]">{row.original.statementRu}</span>
          {row.original.statementKy ? <span className="mt-1 line-clamp-2 block t-meta text-fg-3 [overflow-wrap:anywhere]">{companyFactWords.langKy}: {row.original.statementKy}</span> : null}
          {row.original.statementEn ? <span className="mt-1 line-clamp-2 block t-meta text-fg-3 [overflow-wrap:anywhere]">{companyFactWords.langEn}: {row.original.statementEn}</span> : null}
        </span>
      ),
    },
    {
      id: "source", accessorFn: (fact) => `${COMPANY_FACT_SOURCE_WORD[fact.source]} ${fact.sourceRef ?? ""}`, header: companyFactWords.source, meta: { wide: true, mobile: "hide" },
      cell: ({ row }) => (
        <span className="block min-w-0">
          <span className="block t-body-compact text-fg-2">{COMPANY_FACT_SOURCE_WORD[row.original.source]}</span>
          {row.original.sourceRef ? <span className="block max-w-56 truncate t-meta text-fg-3 [contain:inline-size]" title={row.original.sourceRef}>{row.original.sourceRef}</span> : null}
        </span>
      ),
    },
    {
      id: "verified", accessorFn: (fact) => fact.verifiedAt, header: companyFactWords.verifiedAt,
      cell: ({ row }) => (
        <span className="block min-w-28">
          <span className="block tabular-nums text-fg">{companyFactDateLabel(row.original.verifiedAt)}</span>
          <span className="block t-meta text-fg-3 [overflow-wrap:anywhere] max-md:hidden">{companyFactWords.verifiedBy(row.original.verifiedByName)}</span>
        </span>
      ),
    },
  ];
  if (canEdit) {
    columns.push({
      id: "actions", header: companyFactWords.actions, enableSorting: false, meta: { label: companyFactWords.actions, fit: true },
      cell: ({ row }) => row.original.status === "active" ? (
        <span className="flex flex-wrap items-start gap-2">
          <CompanyFactVerifyButton fact={row.original} />
          <Button variant="outline" onClick={() => onEdit(row.original)} aria-label={`${companyFactWords.edit}: ${companyFactTopicTitle(row.original.topic)}`}>{companyFactWords.edit}</Button>
        </span>
      ) : null,
    });
  }
  return columns;
}
