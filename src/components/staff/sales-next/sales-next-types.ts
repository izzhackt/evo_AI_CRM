import type { SalesExcelSummary } from "@/lib/sales-excel-summary";
import type { SalesRateCurrency } from "@/lib/sales-evo-rate";

/** Файл чека в ячейке таблицы: ссылка на скачивание и имя для подсказки. */
export type SalesRowFile = Readonly<{ id: string; href: string; name: string }>;
/**
 * Данные «Отчёта продаж» нового вида — только то, что видно на экране, простыми значениями (строки, числа): сервер страницы
 * готовит их из чтений (`readSalesRegisterPage`), клиентский кусок рисует. Поля записей, которых на экране нет (`sourceSha256`,
 * `sourceKey`, `notes`), сюда не попадают; запись целиком — в панели, её рисует сервер.
 */
export type SalesRowData = Readonly<{
  id: string;
  /** Адрес отчёта с открытой записью (`?record=`). */
  href: string;
  /** «№» в таблице: номер записи в выборке. */
  number: number;
  name: string;
  /** Телефон студента, как записан в отчёте (столбец таблицы отдела с 27.12.2026). */
  phone: string;
  /** Колонки таблицы по таблице владельца: каждая — как записана в отчёте (пусто — пусто), ничего не придумывается. */
  country: string;
  university: string;
  program: string;
  direction: string;
  intake: string;
  /** Статус оплаты, как записан в отчёте. */
  status: string;
  /** Родители и платёжные поля (499): «ДД.ММ.ГГГГ», заметка о чеке, файлы, доплаты по строке. */
  parentName: string;
  parentPhone: string;
  paidDate: string | null;
  receiptNote: string;
  receiptFiles: readonly SalesRowFile[];
  extras: readonly Readonly<{ id: string; text: string; note: string; date: string | null; files: readonly SalesRowFile[] }>[];
  /** Сумма договора и оплаты без валюты («1 900,00») и их валюты отдельными столбцами. */
  costAmount: string | null;
  costCurrency: string | null;
  paidAmount: string | null;
  paidCurrency: string | null;
  /** «01.12.2026»; даты продажи нет — null. */
  dateFull: string | null;
  /** Долг числом (стоимость − оплачено в валюте договора) для подсветки; null — долга нет в данных. */
  debtMinor: number | null;
  manager: string;
  /** Дата продажи ISO — для сортировки. */
  signingDate: string | null;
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

/** Предупреждение сводки на виду: что не вошло или почему суммы не посчитаны, и где это поправить. */
export type SalesNote = Readonly<{ text: string; link: Readonly<{ href: string; label: string }> | null }>;
/** Сводка отчёта как в таблице отдела: план, факт и поступления по менеджерам, блок валют и строка курсов. */
export type SalesSheetSummaryData = Readonly<{
  /** null — строки выборки не прочитаны целиком: цифр по менеджерам и валютам нет, причина в `notes`. */
  summary: SalesExcelSummary | null;
  /** Число продаж по серверному счёту, когда строк нет; иначе null. */
  sales: number | null;
  /** Курсы EVO по всем `SALES_RATE_CURRENCIES` и день последней правки («17.12.26»); null — курс не задан или не прочитан. */
  rates: Readonly<{ date: string | null; items: readonly Readonly<{ currency: SalesRateCurrency; kgs: number | null }>[] }>;
  notes: readonly SalesNote[];
}>;

export type SalesSavedData = Readonly<{
  name: string;
  facts: string;
  caseCreated: boolean;
  /** Куда ведёт кнопка и как она называется: дело — «Открыть дело», лид — «Открыть лида». */
  open: Readonly<{ href: string; label: string }> | null;
}>;
