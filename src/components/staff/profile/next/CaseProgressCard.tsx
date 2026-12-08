import Link from "next/link";
import type { ReactNode } from "react";

import type { CaseOverviewInput } from "../CaseOverview";
import { ApplicationsValue } from "./CaseApplications";
import { NamedCard } from "./NamedCard";

type Row = Readonly<{ key: string; label: string; value: ReactNode; href: string | null; linkLabel: string }>;

const LINK = "inline-flex min-h-11 items-center whitespace-nowrap t-label text-fg underline underline-offset-4 hover:text-fg-2";

/**
 * «Ход дела» на «Обзоре» (решение владельца 08.12.2026, драфт «Обзора»): документы, заявки, оплата и переписка
 * строками слева, под задачами, — каждая с переходом в свою вкладку. Раньше эти четыре строки стояли в «Сведениях»
 * справа среди людей и контактов. Значения те же (`caseFactValues`); нет значения (нет права на оплату) — нет строки.
 */
export function CaseProgressCard({ input, documents, payment, chat }: Readonly<{
  input: CaseOverviewInput;
  documents: ReactNode;
  payment: ReactNode;
  chat: ReactNode;
}>) {
  const rows: Row[] = [
    { key: "documents", label: "Документы", value: documents, href: input.hrefs.documents, linkLabel: "Документы" },
    { key: "applications", label: "Заявки", value: <ApplicationsValue input={input} />, href: input.hrefs.route, linkLabel: "Вузы" },
    { key: "payment", label: "Оплата", value: payment, href: input.hrefs.money, linkLabel: "Деньги" },
    { key: "chat", label: "Переписка", value: chat, href: input.work.chat.kind === "forbidden" ? null : input.hrefs.messages, linkLabel: "Переписка" },
  ].filter((row) => row.value !== null && row.value !== undefined);
  return (
    <NamedCard title="Ход дела" id="case-progress" testId="v3-case-progress" className="pb-1" bodyClassName="px-0">
      <ul className="@container border-t border-border">
        {rows.map((row) => (
          <li key={row.key} data-testid={`v3-case-progress-${row.key}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-border px-5 py-2.5 last:border-b-0 @lg:grid-cols-[7.5rem_minmax(0,1fr)_auto]">
            <span className="col-span-2 t-meta text-fg-2 @lg:col-span-1">{row.label}</span>
            <div className="min-w-0 t-body-compact text-fg">{row.value}</div>
            {row.href ? <Link href={row.href} className={LINK}>{row.linkLabel}</Link> : <span aria-hidden="true" />}
          </li>
        ))}
      </ul>
    </NamedCard>
  );
}
