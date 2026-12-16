/**
 * Данные «Отчёта продаж» нового вида — только то, что видно на экране, простыми значениями (строки, числа): сервер страницы
 * готовит их из чтений (`readSalesRegisterPage`), клиентский кусок рисует. Поля записей, которых на экране нет (`sourceSha256`,
 * `sourceKey`, `notes`, телефон), сюда не попадают; запись целиком — в панели, её рисует сервер.
 */
export type SalesRowData = Readonly<{
  id: string;
  /** Адрес отчёта с открытой записью (`?record=`). */
  href: string;
  name: string;
  /** «Страна · программа» — как раньше, для подписи записи. */
  place: string;
  /** Колонки таблицы по таблице владельца: каждая — как записана в отчёте (пусто — «—»), ничего не придумывается. */
  country: string;
  university: string;
  program: string;
  intake: string;
  /** Статус оплаты, как записан в отчёте. */
  status: string;
  /** Долг числом (стоимость − оплачено в валюте договора) для подсветки; null — долга нет в данных. */
  debtMinor: number | null;
  manager: string;
  /** Дата продажи ISO (для сортировки) и её слова: «ДД.ММ» и год другой продажи под ней. */
  signingDate: string | null;
  dateDay: string | null;
  dateYear: string | null;
  reportMonth: Readonly<{ dateTime: string; compact: string; words: string }> | null;
  cost: string | null;
  costMinor: number | null;
  paid: string | null;
  paidTitle: string | null;
  /** Оплата в другой валюте, пересчитанная в валюту договора: «500 USD по курсу EVO» или «… в валюте договора»; иначе null. */
  paidContract: string | null;
  paidMinor: number | null;
  remainder: string | null;
  remainderTitle: string | null;
  noRemainder: string | null;
  /** «Уточнить: …», «Сверено», «Статус не указан», «В архиве» словами записи. */
  reviewText: string;
  reviewTone: "review" | "quiet";
  refusal: Readonly<{ word: string; tone: "warn" | "danger" }> | null;
  /** «Убрать» / «Вернуть» (307): у тех, кто может менять записи, и не в «Архиве». */
  action: Readonly<{ version: number; withdrawn: boolean; requestId: string }> | null;
}>;

/** Предупреждение сводки на виду: что не вошло или почему долг не посчитан, и где это поправить. */
export type SalesBandNote = Readonly<{ text: string; link: Readonly<{ href: string; label: string }> | null }>;
/** Сводка периода: продажи против плана и деньги по валюте договора (строки валют, без пересчёта между ними). */
export type SalesBandData = Readonly<{
  /** null — числа нет (чтение не удалось или строк слишком много при фильтрах). */
  sales: number | null;
  salesError: string | null;
  /** «по дате продажи», «…, с фильтрами». */
  basis: string;
  /** «план 35 · осталось 29», «план не задан» (только по прочитанному плану); null — о плане сказать нечего или выбраны фильтры. */
  plan: string | null;
  /** Доля плана в процентах для кольца (как на «Главном»); null — плана нет, числа нет или выбраны фильтры. */
  percent: number | null;
  /** null — суммы не посчитаны (строк больше, чем читается целиком). */
  money: Readonly<{ cost: readonly string[]; paid: readonly string[]; debt: readonly string[] }> | null;
  notes: readonly SalesBandNote[];
  /** «Курс EVO: 1 USD = 87,5 KGS · EUR — не задан»; null — курс не нужен и не задан. */
  rateText: string | null;
}>;

export type SalesCashData =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "ok"; totals: readonly Readonly<{ currency: string; payments: string; refunds: string; net: string }>[] }>;

export type SalesSavedData = Readonly<{
  name: string;
  facts: string;
  caseCreated: boolean;
  openHref: string | null;
}>;

/** «Продажи по менеджерам»: число, стоимость и долг по валюте договора (по тем же правилам, что у сводки). */
export type SalesManagersLine = Readonly<{ name: string; count: number; cost: readonly string[]; debt: readonly string[] }>;
export type SalesManagersData = Readonly<{ managers: readonly SalesManagersLine[]; total: SalesManagersLine }>;
