import {
  DOCUMENT_GROUPS,
  DOCUMENT_KIND_CATALOG,
  countryDocumentChecklist,
  documentGroupLabel,
  documentKind,
  documentKindForLabel,
  isDocumentGroupCode,
  isDocumentKindCode,
  type DocumentGroupCode,
  type DocumentKindCode,
} from "./portal/document-catalog.ts";

/**
 * Выбор пункта дела сотрудником (задача владельца 07.12.2026: «почему тут не выборы?»): вид документа из каталога или
 * «Другое…» со своим названием и группа из кодов групп. Одна функция для формы (варианты) и для сервера (строгая проверка).
 */

/** Значение «Другое…» в выборе вида: своё название, без кода вида. */
export const OTHER_DOCUMENT_KIND = "other";

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001F\u007F]/;
const MAX_LABEL_LENGTH = 500;

export type DocumentKindOption = Readonly<{
  kind: DocumentKindCode;
  /** Название пункта: из списка страны дела (с условием) или название вида. */
  label: string;
  group: DocumentGroupCode;
}>;

export type DocumentKindOptions = Readonly<{
  /** Документы списка страны дела, которых в деле ещё нет, в порядке списка. */
  country: readonly DocumentKindOption[];
  /** Остальные виды каталога в порядке каталога. */
  other: readonly DocumentKindOption[];
}>;

export type DocumentGroupOption = Readonly<{ code: DocumentGroupCode; label: string }>;

/** Группы, которые сотрудник может выбрать (без служебной группы импорта). */
export const SELECTABLE_DOCUMENT_GROUPS: readonly DocumentGroupOption[] = Object.freeze(
  DOCUMENT_GROUPS.filter((group) => group.selectable).map((group) => Object.freeze({ code: group.code, label: group.label })),
);

function isSelectableGroup(value: string): value is DocumentGroupCode {
  return isDocumentGroupCode(value) && SELECTABLE_DOCUMENT_GROUPS.some((group) => group.code === value);
}

/**
 * Варианты «Новый документ»: сначала документы списка страны, которых в деле нет, потом остальные виды. Вид, все пункты
 * которого из списка уже есть в деле, в первой части не предлагается; во второй он остаётся (ещё один экземпляр бывает нужен).
 * Если вид стоит в списке дважды (два рекомендательных письма), в первой части — следующий недостающий пункт, например
 * «Рекомендательное письмо 2», когда первое уже есть. Направление без списка — все виды во второй части.
 */
export function documentKindOptions(
  listKey: string | null | undefined,
  presentKinds: Iterable<DocumentKindCode | null | undefined>,
): DocumentKindOptions {
  // Сколько пунктов каждого вида уже в деле. В списке страны вид может стоять несколько раз (два рекомендательных письма,
  // 454): предлагается первый пункт этого вида, которого в деле ещё нет, и вид остаётся одним вариантом выбора.
  const present = new Map<DocumentKindCode, number>();
  for (const kind of presentKinds) if (kind) present.set(kind, (present.get(kind) ?? 0) + 1);
  const seen = new Map<DocumentKindCode, number>();
  const country = countryDocumentChecklist(listKey)
    .filter((item) => {
      const index = seen.get(item.kind) ?? 0;
      seen.set(item.kind, index + 1);
      return index === (present.get(item.kind) ?? 0);
    })
    .map((item) => Object.freeze({ kind: item.kind, label: item.label, group: item.group }));
  const offered = new Set(country.map((item) => item.kind));
  const other = DOCUMENT_KIND_CATALOG
    .filter((kind) => !offered.has(kind.code))
    .map((kind) => Object.freeze({ kind: kind.code, label: kind.label, group: kind.group }));
  return Object.freeze({ country: Object.freeze(country), other: Object.freeze(other) });
}

export type DocumentSlotChoice = Readonly<{
  kindCode: DocumentKindCode | null;
  label: string;
  groupCode: DocumentGroupCode;
  groupLabel: string;
}>;

/**
 * Строгая проверка выбора перед записью. Принимает:
 *   - вид из каталога и пустое название — пункт получает название вида;
 *   - вид из каталога и название, которое каталог знает именно для этого вида (название пункта списка страны, прежнее
 *     название) — так форма изменения сохраняет «Сертификат по языку (HSK, IELTS или TOEFL)», не переименовывая его;
 *   - «Другое…» и своё название (1–500 знаков без управляющих символов); если это точное название вида, пункт получает
 *     его код;
 *   - группу — только из выбираемых кодов групп.
 * Всё остальное — null (сервер отвечает «invalid»).
 */
export function resolveDocumentSlotChoice(
  input: Readonly<{ kind: string; label: string; group: string }>,
): DocumentSlotChoice | null {
  const kind = input.kind.trim();
  const label = input.label.trim();
  const group = input.group.trim();
  if (!isSelectableGroup(group)) return null;
  if (label.length > MAX_LABEL_LENGTH || CONTROL_CHARACTER_PATTERN.test(label)) return null;

  let kindCode: DocumentKindCode | null;
  let slotLabel: string;
  if (kind === OTHER_DOCUMENT_KIND) {
    if (label.length === 0) return null;
    kindCode = documentKindForLabel(label);
    slotLabel = label;
  } else if (isDocumentKindCode(kind)) {
    if (label.length > 0 && documentKindForLabel(label) !== kind) return null;
    kindCode = kind;
    slotLabel = label.length > 0 ? label : documentKind(kind).label;
  } else {
    return null;
  }
  return Object.freeze({ kindCode, label: slotLabel, groupCode: group, groupLabel: documentGroupLabel(group) });
}

/** Группа по умолчанию для вида; для «Другое…» — «Другое». */
export function defaultDocumentGroup(kind: string): DocumentGroupCode {
  return isDocumentKindCode(kind) ? documentKind(kind).group : "other";
}

/**
 * Порядок групп вкладки «Документы» (409): группы по этапам — в порядке каталога («Основные документы», «Для поступления»…),
 * группа без кода (своя или прежняя группа импорта) — после них, в порядке появления. Группа узнаётся по коду любого её пункта.
 */
export function orderDocumentGroupsByStage<T extends Readonly<{ items: readonly Readonly<{ groupCode: DocumentGroupCode | null }>[] }>>(
  groups: readonly T[],
): T[] {
  const stage = (group: T): number => {
    const index = DOCUMENT_GROUPS.findIndex((entry) => group.items.some((item) => item.groupCode === entry.code));
    return index < 0 ? DOCUMENT_GROUPS.length : index;
  };
  return groups.map((group, appearance) => ({ group, appearance, order: stage(group) }))
    .sort((left, right) => left.order - right.order || left.appearance - right.appearance)
    .map(({ group }) => group);
}
