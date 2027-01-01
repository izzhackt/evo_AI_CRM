import type { ExpenseCommandStatus } from "@/lib/v3/finance-expenses-commands";

/** Что написать под формой после команды. */
export const EXPENSE_MESSAGES: Readonly<Record<ExpenseCommandStatus, string>> = {
  saved: "",
  invalid: "Проверьте даты, сумму и длину полей.",
  denied: "Нет права на это действие. В режиме «Смотреть как» записи не меняются.",
  conflict: "Этот запрос уже записан с другими данными. Обновите страницу и проверьте список.",
  category: "Эта категория в архиве: выберите другую.",
  already: "Расход уже отменён. Обновите страницу.",
  exists: "Такая категория уже есть.",
  unavailable: "Не получилось. Данные остались в форме — повторите.",
};
