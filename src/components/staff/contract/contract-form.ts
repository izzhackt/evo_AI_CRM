import { CONTRACT_CURRENCIES, type ContractField } from "@/lib/v3/contract-fields";

export type ContractInput = Readonly<{
  code: ContractField; label: string; type?: "date" | "tel" | "email"; inputMode?: "numeric" | "decimal";
  options?: readonly string[]; wide?: boolean;
}>;

/** Поля формы договора по разделам. Коды и проверки — в `lib/v3/contract-fields`. */
export const CONTRACT_SECTIONS: readonly Readonly<{ title: string; fields: readonly ContractInput[] }>[] = [
  {
    title: "Клиент",
    fields: [
      { code: "clientName", label: "ФИО как в паспорте", wide: true },
      { code: "passportSeries", label: "Паспорт: серия" },
      { code: "passportNumber", label: "Паспорт: номер" },
      { code: "passportIssuedDate", label: "Дата выдачи", type: "date" },
      { code: "passportIssuedBy", label: "Кем выдан" },
      { code: "address", label: "Адрес регистрации", wide: true },
      { code: "phone", label: "Телефон", type: "tel" },
      { code: "email", label: "Email", type: "email" },
    ],
  },
  {
    title: "Договор",
    fields: [
      { code: "contractNumber", label: "Номер договора" },
      { code: "contractDate", label: "Дата договора", type: "date" },
      { code: "program", label: "Программа" },
      { code: "country", label: "Страна обучения" },
      { code: "reviewDays", label: "Срок подачи, рабочих дней", inputMode: "numeric" },
    ],
  },
  {
    title: "Оплата",
    fields: [
      { code: "price", label: "Стоимость услуг", inputMode: "decimal" },
      { code: "currency", label: "Валюта", options: CONTRACT_CURRENCIES },
      { code: "stage1", label: "1-й платёж: при подписании", inputMode: "decimal" },
      { code: "stage2", label: "2-й платёж: документы готовы", inputMode: "decimal" },
      { code: "stage3", label: "3-й платёж: есть приглашение", inputMode: "decimal" },
    ],
  },
];
