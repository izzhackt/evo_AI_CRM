import Link from "next/link";

import { KeyFacts, type KeyFact } from "@/components/kit/KeyFacts";

import type { LeadNextSource } from "../card/lead-card-types";
import { HandoffResponseSummary } from "../ProfileSalesTransition";
import { readLeadInterestState, type LeadInterestState } from "../LeadInterestFact";

const LINK = "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg";

/**
 * «Интересует» читается отдельно (`readLeadInterestState`, как у прежней строки «Сведений»): карточка ждёт это
 * чтение за своей границей `Suspense`, остальная страница рисуется сразу.
 */
export async function LeadSideFactsLoader({ source }: Readonly<{ source: LeadNextSource }>) {
  return <LeadSideFacts source={source} interest={await readLeadInterestState(source.leadId)} />;
}

/**
 * То, что читается, а не заполняется, под «Ещё поля»: последний контакт, «Интересует», переписки, «Приём дела». Нет
 * значения — строки нет; сбой чтения «Интересует» называется словами.
 */
export function LeadSideFacts({ source, interest }: Readonly<{ source: LeadNextSource; interest: LeadInterestState | null }>) {
  const { facts } = source;
  const items: KeyFact[] = [
    {
      label: "Последний контакт",
      value: facts.lastContact ? (
        <><time dateTime={facts.lastContact.at} className="font-mono tabular-nums">{facts.lastContact.label}</time><span className="text-fg-2"> · {facts.lastContact.what}</span></>
      ) : null,
    },
    {
      label: "Интересует",
      value: interest?.status === "value" ? <span data-testid="v3-lead-interest">{interest.direction}</span>
        : interest?.status === "error" ? <span role="alert" className="text-fg-2">не прочитано</span> : null,
    },
    {
      label: "Переписка",
      value: facts.conversations.length > 0 ? (
        <>{facts.conversations.map((conversation) => (
          <Link key={conversation.id} href={conversation.href} className={`${LINK} flex w-fit`}>{conversation.subject}</Link>
        ))}</>
      ) : null,
    },
    {
      label: "Приём дела",
      value: facts.answer ? (
        <>
          <HandoffResponseSummary current={facts.answer.current} />
          {facts.answer.href ? <Link href={facts.answer.href} className={`${LINK} flex w-fit`}>Ответить в деле</Link> : null}
        </>
      ) : null,
    },
  ];
  return (
    <div data-testid="v3-lead-facts">
      <KeyFacts facts={items} columns={1} />
    </div>
  );
}
