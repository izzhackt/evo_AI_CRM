import { StatusBadge, type DataTableColumn, type StatusTone } from "@/components/kit";
import { CompanyFactVerifyButton } from "@/components/staff/settings/CompanyFactForm";
import { Button } from "@/components/ui/button";
import { companyFactDateLabel, type CompanyFact } from "@/lib/ai-agents/company-facts";
import {
  COMPANY_FACT_AUDIENCE_WORD,
  COMPANY_FACT_SOURCE_WORD,
  COMPANY_FACT_VALIDITY_WORD,
  companyFactTopicTitle,
  companyFactWords,
} from "@/lib/v3/wording";

const VALIDITY_TONE: Readonly<Record<CompanyFact["validity"], StatusTone>> = { unlimited: "neutral", ok: "ok", expiring: "warn", expired: "danger" };

export function unavailableLine(status: "not_ready" | "denied" | "unavailable"): string {
  return status === "denied" ? companyFactWords.denied : status === "not_ready" ? companyFactWords.notReady : companyFactWords.unavailable;
}

export function buildColumns(canEdit: boolean, onEdit: (fact: CompanyFact) => void): DataTableColumn<CompanyFact>[] {
  const columns: DataTableColumn<CompanyFact>[] = [
    {
      id: "topic", accessorFn: (fact) => `${companyFactTopicTitle(fact.topic)} ${fact.topic} ${COMPANY_FACT_AUDIENCE_WORD[fact.audience] ?? ""}`, header: companyFactWords.topic, meta: { mobile: "title" }, enableHiding: false,
      cell: ({ row }) => (
        <span className="block min-w-52 max-w-64">
          <span className="block font-medium text-fg [overflow-wrap:anywhere]">{companyFactTopicTitle(row.original.topic)}</span>
          <span className="block truncate t-meta text-fg-3 [contain:inline-size]" title={row.original.topic}>{row.original.topic}</span>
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
      id: "until", accessorFn: (fact) => fact.validUntil ?? "9999-12-31", header: companyFactWords.validUntil,
      cell: ({ row }) => {
        const fact = row.original;
        const flagged = fact.status === "active" && (fact.validity === "expired" || fact.validity === "expiring");
        return (
          <span className="block min-w-0" data-validity={fact.validity}>
            <span className="block tabular-nums text-fg">{fact.validUntil ? companyFactDateLabel(fact.validUntil) : companyFactWords.noLimit}</span>
            {flagged
              ? <StatusBadge tone={VALIDITY_TONE[fact.validity]} label={COMPANY_FACT_VALIDITY_WORD[fact.validity] ?? ""} title={companyFactWords.validityLine(fact.validity, fact.daysLeft)} className="mt-1" />
              : null}
            {flagged ? <span className="block t-meta text-fg-3">{companyFactWords.validityLine(fact.validity, fact.daysLeft)}</span> : null}
            <span className="mt-1 block t-meta text-fg-3">{companyFactWords.verifiedAt} {companyFactDateLabel(fact.verifiedAt)}</span>
            <span className="block truncate t-meta text-fg-3 [contain:inline-size] max-md:hidden" title={companyFactWords.verifiedBy(fact.verifiedByName)}>{companyFactWords.verifiedBy(fact.verifiedByName)}</span>
          </span>
        );
      },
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
