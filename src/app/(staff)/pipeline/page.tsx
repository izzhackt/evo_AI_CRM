import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { PipelineClosedNextLazy, PipelineNextLazy, PipelinePreviewNextLazy } from "@/components/staff/pipeline-next/PipelineNextLazy";
import { ClosedLeadsList } from "@/components/staff/closure/ClosedLeadsList";
import { ManualLeadDisclosure, ManualLeadForm, ManualLeadTrigger } from "@/components/staff/ManualLeadForm";
import { requireV3PageActor } from "@/lib/platform-guards";
import { isStaffPreview } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { b2bFunnelColumn, b2bLeadPartners } from "@/lib/v3/b2b";
import { readB2bFunnel } from "@/lib/v3/b2b-source";
import { parseClosedLeadsCursor, readClosedLeads, type ClosedLeadsPage } from "@/lib/platform-closure";
import { readTestLeadIds } from "@/lib/platform-lead-test";
import { closureWords } from "@/lib/v3/wording";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { readFunnelPhotos } from "@/lib/v3/lead-photos-source";
import {
  readPipelineWorkspace,
  readPipelineStages,
  type PipelineBoardFilters,
} from "@/lib/v3/pipeline-source";
import type { PipelineQuery } from "@/lib/v3/pipeline-query";
import { parseStageView } from "@/lib/v3/pipeline-stage-ticks";
import { unsortedForBoard } from "@/lib/v3/sales-unsorted";
import { readSalesUnsorted, readSalesUnsortedPhoneMatches } from "@/lib/v3/sales-unsorted-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Воронка продаж" };

/**
 * Имена параметров — контракт адресной строки, на него ссылаются другие
 * экраны (например, карточки главной). Не переименовывать. `lead` — лид, из
 * карточки которого вернулись: его читает сама доска, отмечает и листается к нему.
 */
type SearchParams = Readonly<{
  q?: string | string[];
  stage?: string | string[];
  due?: string | string[];
  assignment?: string | string[];
  owner?: string | string[];
  handed?: string | string[];
  /** «Закрытые» (миграция 246): список закрытых лидов вместо доски. */
  view?: string | string[];
  cursor?: string | string[];
}>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARACTER_PATTERN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const MAX_QUERY_LENGTH = 200;

export default async function PipelinePart({
  searchParams,
}: Readonly<{ searchParams: Promise<SearchParams> }>) {
  const [params, actor] = await Promise.all([
    searchParams,
    requireV3PageActor("/pipeline"),
  ]);
  if (params.view !== undefined) return closedLeadsPart(actor, params);
  // Проекция передач (`readCompletedSalesHandoffs`) отказывает просмотру роли, а без неё доска положила бы
  // переданных лидов в рабочие колонки. Как «Динамика» и «Сегодня»: при просмотре доски нет, это не сбой.
  if (isStaffPreview(actor)) return previewPart();
  const query = parseBoardQuery(params);

  const stages = readPipelineStages();
  // Отмеченные этапы (`?stage=`) — представление, а не фильтр чтения: доска читает все этапы, поэтому у каждого в «Фильтрах» настоящее
  // число, а галочка отбирает на месте (`PipelineNextPage`).
  const filters: PipelineBoardFilters = Object.freeze({
    query: query.q,
    stage: "all",
    due: query.due,
    assignment: query.assignment,
    ownerMembershipId: query.owner,
  });
  const [{ board, ownerOptions, canCreateLead }, unsortedRead, unsortedByPhone, partnerRead] = await Promise.all([
    readPipelineWorkspace(actor, filters),
    readSalesUnsorted(),
    readSalesUnsortedPhoneMatches(query.q),
    // Партнёры «Сотрудничества» — только администратору и руководителю отдела продаж; сбой их чтения доску не ломает.
    readB2bFunnel(actor),
  ]);
  // Что нашла база по этому запросу (лиды доски и номера колонки): такой лид «Неразобранного» остаётся в своей колонке.
  const unsorted = unsortedForBoard(unsortedRead, { due: query.due, assignment: query.assignment, owner: query.owner, query: query.q },
    new Set([...unsortedByPhone, ...board.leads.map((lead) => lead.id)]));
  // Фото лидов и чатов «Неразобранного»; `null` — фото не положены или не прочитались, тогда доска без места под них.
  const photos = await readFunnelPhotos(actor, board.leads.map((lead) => lead.id), unsorted?.rows.map((row) => row.conversationId) ?? []);
  const leads = photos ? board.leads.map((lead) => ({ ...lead, photoUrl: photos.byLead.get(lead.id) ?? null })) : board.leads;
  const unsortedRows = unsorted && photos ? unsorted.rows.map((row) => ({ ...row, photoUrl: photos.byConversation.get(row.conversationId) ?? null })) : unsorted?.rows ?? [];
  const ownerRows = ownerOptions?.rows ?? [];
  // Пометки — отдельными узлами, а не одним фрагментом: прежняя разметка (в том числе `useId`) остаётся той же.
  const ownersNote = ownerRows.length > 0 && ownerOptions?.hasNext ? (
    <p className="t-meta mt-1 text-fg-3">
      Показаны первые 100 сотрудников.
    </p>
  ) : null;
  const truncatedNote = board.truncated ? (
    <p className="t-meta mt-2 text-fg-3">
      Прочитаны первые 4000 лидов — уточните поиск или фильтры.
    </p>
  ) : null;

  // Вид страницы: одна строка над столбцами и столбцы этапов.
  return (
    <ManualLeadDisclosure>
      <PipelineNextLazy
        query={query}
        truncated={board.truncated}
        actions={canCreateLead ? <ManualLeadTrigger compact /> : undefined}
        canBroadcast={actor.systemRole === "admin" && !isStaffPreview(actor)}
        form={canCreateLead ? <ManualLeadForm requestId={randomUUID()} ownerId={actor.membershipId}
          owners={ownerRows.map(owner => ({ id: owner.membershipId, displayName: owner.displayLabel }))} /> : undefined}
        notes={<>{ownersNote}{truncatedNote}</>}
        stages={stages}
        leads={leads}
        canMove={canCreateLead && !actor.viewOnly}
        ownerOptions={ownerRows}
        viewerId={actor.membershipId}
        today={dayInOrganizationTimezone(new Date())}
        unsorted={unsorted && { ...unsorted, rows: unsortedRows, requestIds: Object.fromEntries(unsorted.rows.map((row) => [row.leadId, randomUUID()])) }}
        hasUnsorted={unsortedRead !== null}
        partners={b2bFunnelColumn(partnerRead, query)}
        leadPartners={b2bLeadPartners(partnerRead)}
      />
    </ManualLeadDisclosure>
  );
}

const CLOSED_VIEW_PATH = "/pipeline?view=closed";

function previewPart() {
  return <PipelinePreviewNextLazy closedHref={CLOSED_VIEW_PATH} closedLabel={closureWords.lead.closedList} />;
}

/**
 * «Закрытые лиды»: отдельная страница-список поверх той же навигации «Воронки
 * продаж». Адрес — `?view=closed[&cursor=…]`, другие параметры доски сюда не
 * относятся и отклоняются.
 */
async function closedLeadsPart(actor: ActivePlatformActor, params: SearchParams) {
  const view = singleValue(params.view);
  const rawCursor = singleValue(params.cursor);
  const extra = Object.entries(params).some(([key, value]) => value !== undefined && key !== "view" && key !== "cursor");
  const cursor = rawCursor === undefined ? null : parseClosedLeadsCursor(rawCursor);
  if (view !== "closed" || extra || (rawCursor !== undefined && cursor === null)) notFound();
  let page: ClosedLeadsPage | null = null;
  try {
    page = await readClosedLeads(actor, { cursor });
  } catch {
    page = null;
  }
  // Тестовые лиды стоят в списке с меткой «Тест», но в числе над ним их нет (№46).
  const testIds = page ? await readTestLeadIds(actor, page.rows.map((row) => row.leadId)) : null;
  const here = cursor ? `${CLOSED_VIEW_PATH}&cursor=${encodeURIComponent(cursor)}` : CLOSED_VIEW_PATH;
  const list = (
    <ClosedLeadsList
      page={page}
      readOnly={isStaffPreview(actor)}
      retryHref={here}
      firstHref={CLOSED_VIEW_PATH}
      nextHref={page?.nextCursor ? `${CLOSED_VIEW_PATH}&cursor=${encodeURIComponent(page.nextCursor)}` : null}
      paged={cursor !== null}
      leadHref={(leadId) => `/profile?id=${leadId}&returnTo=${encodeURIComponent(here)}`}
      testIds={testIds}
    />
  );
  const closedCount = page && cursor === null && page.nextCursor === null ? page.rows.filter((row) => !testIds?.has(row.leadId)).length : null;
  // «Новый вид» (переключатель администратора): тот же список, рамка нового вида с возвратом к доске.
  return <PipelineClosedNextLazy title={closureWords.lead.closedListTitle} count={closedCount} backLabel={closureWords.lead.backToBoard}>{list}</PipelineClosedNextLazy>;
}

function parseBoardQuery(params: SearchParams): PipelineQuery {
  // Этапы читает сама доска; здесь — только отказ на значение, которого она не знает.
  if (parseStageView(singleValue(params.stage)) === null) notFound();
  return Object.freeze({
    q: parseSearchText(params.q),
    due: parseOneOf(params.due, ["overdue", "today", "unscheduled"] as const),
    assignment: parseOneOf(
      params.assignment,
      ["unassigned", "mine"] as const,
    ),
    owner: parseOwner(params.owner),
    handed: parseHanded(params.handed),
  });
}

function parseSearchText(raw: string | string[] | undefined): string | null {
  const value = singleValue(raw);
  if (value === undefined) return null;
  if (
    CONTROL_CHARACTER_PATTERN.test(value) ||
    value.length > MAX_QUERY_LENGTH
  ) {
    notFound();
  }
  const normalized = value.trim();
  return normalized === "" ? null : normalized;
}

function parseOneOf<Value extends string>(
  raw: string | string[] | undefined,
  values: readonly Value[],
): Value | "all" {
  const value = singleValue(raw);
  if (value === undefined || value === "" || value === "all") return "all";
  const matched = values.find((one) => one === value);
  if (matched === undefined) notFound();
  return matched;
}

function parseOwner(raw: string | string[] | undefined): string | null {
  const value = singleValue(raw);
  if (value === undefined || value === "") return null;
  if (!UUID_PATTERN.test(value)) notFound();
  return value;
}

function parseHanded(raw: string | string[] | undefined): "latest" | "all" {
  const value = singleValue(raw);
  if (value === undefined || value === "") return "latest";
  if (value !== "all") notFound();
  return "all";
}

function singleValue(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) notFound();
  return value;
}
