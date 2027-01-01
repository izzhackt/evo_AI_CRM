import { notFound } from "next/navigation";

export const metadata = { title: "Страница не найдена" };

/**
 * Сюда прокси ведёт сотрудника с адреса, которого в CRM нет (`?from=` — какого). Это обычная «Страница не найдена»
 * внутри оболочки с кнопкой «В мой раздел» (`(staff)/not-found.tsx`), а не отдельный экран.
 */
export default function UnknownAddressPage(): never {
  notFound();
}
