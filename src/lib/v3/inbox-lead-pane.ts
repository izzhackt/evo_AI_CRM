/**
 * Панель лида справа от чата «WhatsApp» (решение владельца 11.12.2026): чистая логика без React и без сервера, её читают
 * клиентская панель и Node-тесты. Панель рисует только то, что есть в модели: нет значения и нет права править — нет строки.
 */
import { leadMoney } from "../../components/staff/profile/lead-work-view.ts";
import { leadChannelText, type LeadChannelRead } from "../lead-channel-contract.ts";
import type { LeadSaleConditions } from "../lead-sale-conditions-contract.ts";
import { formatFullPhone } from "../phone-display.ts";
import { LEAD_DIRECTIONS } from "../platform-manual-lead-contract.ts";
import { v3InboxMediaTitle } from "./inbox-media-view.ts";
import type { V3InboxMessageMedia } from "./inbox-media.ts";
import type { InboxChatMessage } from "./whatsapp-chat.ts";

export type LeadDirectionCode = keyof typeof LEAD_DIRECTIONS;

/** Всё, что серверная страница читает про лида открытого чата; уходит в клиентскую панель как есть (только простые данные). */
export type InboxLeadPaneData = Readonly<{
  leadId: string;
  /** Версия процесса лида: её просит команда «Новая задача». */
  workflowVersion: string;
  name: string | null;
  /** Телефон клиента лида как записан (для правки — «ожидаемое прежнее значение»). */
  phone: string | null;
  owner: string | null;
  direction: LeadDirectionCode | null;
  /** null — чтение не удалось: строка «Откуда узнал» не рисуется, а не «не известно». */
  channel: LeadChannelRead | null;
  /** null — чтение условий не удалось: строки денег и пожеланий не рисуются. */
  conditions: LeadSaleConditions | null;
  /** Подсказка показа: решает база при каждой записи (`lead.sales.workflow.manage`, не просмотр роли). */
  canEdit: boolean;
  /** Подсказка показа для «Напомнить» (`staff.task.create`, не просмотр роли); задачу всё равно создаёт команда с проверкой в базе. */
  canRemind: boolean;
}>;

export type LeadPaneRowKey = "phone" | "direction" | "source" | "owner" | "service" | "paid" | "budget" | "wishes";
export type LeadPaneRow = Readonly<{ key: LeadPaneRowKey; label: string; value: string | null; editable: boolean }>;
export type LeadPaneRows = Readonly<{ contact: readonly LeadPaneRow[]; deal: readonly LeadPaneRow[] }>;

const joined = (parts: readonly (string | null | undefined)[]): string | null => {
  const shown = parts.map((part) => part?.trim()).filter((part): part is string => Boolean(part));
  return shown.length > 0 ? shown.join(" · ") : null;
};

/** Код направления из слова (`readLeadInterest` отдаёт слово «Китай»): неизвестное слово — null, не выдумка. */
export function leadDirectionFromWord(word: string | null): LeadDirectionCode | null {
  const hit = (Object.entries(LEAD_DIRECTIONS) as [LeadDirectionCode, string][]).find(([, label]) => label === word);
  return hit ? hit[0] : null;
}

const BUDGET_PERIOD: Readonly<Record<string, string>> = { year: "в год", program: "за программу" };

/** Строки панели: значение есть — строка есть; значения нет — строка есть только там, где его можно внести. */
export function leadPaneRows(data: InboxLeadPaneData): LeadPaneRows {
  const { conditions, canEdit } = data;
  const budget = conditions
    ? joined([leadMoney(conditions.conditionsBudgetMinor, conditions.conditionsBudgetCurrency),
      conditions.conditionsBudgetPeriod ? BUDGET_PERIOD[conditions.conditionsBudgetPeriod] : null])
    : null;
  const cost = conditions ? leadMoney(conditions.serviceCostMinor, conditions.serviceCostCurrency) : null;
  const paid = conditions ? leadMoney(conditions.paidMinor, conditions.paidCurrency) : null;
  const candidates: readonly (LeadPaneRow & Readonly<{ group: "contact" | "deal"; available: boolean }>)[] = [
    { group: "contact", available: true, key: "phone", label: "Телефон", value: data.phone?.trim() ? (formatFullPhone(data.phone) ?? data.phone.trim()) : null, editable: canEdit },
    { group: "contact", available: true, key: "direction", label: "Направление",
      value: data.direction ? LEAD_DIRECTIONS[data.direction] : null, editable: canEdit },
    { group: "contact", available: data.channel !== null, key: "source", label: "Откуда узнал",
      value: data.channel ? leadChannelText(data.channel) : null, editable: canEdit },
    { group: "contact", available: true, key: "owner", label: "Ответственный", value: data.owner?.trim() || null, editable: false },
    { group: "deal", available: conditions !== null, key: "service", label: "Услуга и сумма",
      value: joined([conditions?.serviceLabel, cost]), editable: canEdit },
    { group: "deal", available: conditions !== null, key: "paid", label: "Оплачено", value: paid, editable: false },
    { group: "deal", available: conditions !== null, key: "budget", label: "Бюджет клиента", value: budget, editable: canEdit },
    { group: "deal", available: conditions !== null, key: "wishes", label: "Страны и направления",
      value: joined([conditions?.wishesCountries, conditions?.wishesStudyFields]), editable: canEdit },
  ];
  const shown = candidates.filter((row) => row.available && (row.value !== null || row.editable));
  const pick = (group: "contact" | "deal") => shown.filter((row) => row.group === group)
    .map(({ key, label, value, editable }): LeadPaneRow => ({ key, label, value, editable }));
  return { contact: pick("contact"), deal: pick("deal") };
}

export type LeadPaneFile = Readonly<{
  key: string;
  title: string;
  /** Тип словом («PDF», «Изображение»): из вида вложения, не из сырого MIME. */
  kind: string;
  sizeLabel: string | null;
  at: string;
  fromClient: boolean;
  previewHref: string | null;
  downloadHref: string | null;
}>;

/**
 * Файлы этой переписки из уже загруженных сообщений, новые сверху. Берутся только готовые вложения, у которых есть адрес
 * просмотра или скачивания; вложение в обработке или недоступное в список не попадает. У фото и голосовых имя файла
 * служебное, их называет вид (`v3InboxMediaTitle`), имя остаётся у документов.
 */
export function leadPaneFiles(messages: readonly Pick<InboxChatMessage, "id" | "createdAt" | "inbound" | "media">[]): readonly LeadPaneFile[] {
  const files: Readonly<{ file: LeadPaneFile; time: number; order: number }>[] = [];
  let order = 0;
  for (const message of messages) {
    for (const [index, item] of message.media.entries()) {
      order += 1;
      if (item.state !== "available" || (!item.previewHref && !item.downloadHref)) continue;
      const time = Date.parse(message.createdAt);
      files.push({
        file: {
          key: `${message.id}:${item.mediaId ?? index}`,
          title: v3InboxMediaTitle(item as V3InboxMessageMedia).text,
          kind: item.kindLabel, sizeLabel: item.fileSizeLabel, at: message.createdAt, fromClient: message.inbound,
          previewHref: item.previewHref, downloadHref: item.downloadHref,
        },
        time: Number.isFinite(time) ? time : 0, order,
      });
    }
  }
  return files.sort((a, b) => (b.time - a.time) || (b.order - a.order)).map((entry) => entry.file);
}

/** Адрес записи продажи в «Отчёте продаж» (тот же, что в карточке лида). */
export function salesReportHref(reportMonth: string, recordId: string): string {
  const [year, month] = reportMonth.split("-");
  return `/finance?tab=sales&year=${year}&month=${Number(month)}&record=${recordId}`;
}
