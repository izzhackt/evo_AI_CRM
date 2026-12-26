/**
 * Данные меню фильтров-ссылок для списков «Нового вида» («Студенты», «Университеты»). Фильтр, как и раньше, живёт в
 * адресе: пункт меню — ссылка, отбирает сервер. Модель — чистые данные: клиентская панель не получает функций с сервера.
 */
export type LinkFilterOption = Readonly<{
  key: string; label: string; href: string; selected: boolean; count?: number | null;
  /** Пункт внутри раздела (страны «Европы» под пунктом «Европа», 17.12.2026): со сдвигом под название раздела. */
  nested?: boolean;
}>;

export type LinkFilterMenu = Readonly<{
  key: string;
  label: string;
  /** Выбранное значение, если оно не по умолчанию. */
  valueLabel: string | null;
  options: readonly LinkFilterOption[];
  /** Переход из раздела, а не выбор (например, «Менеджеры в отчёте» отчёта продаж): ссылка под вариантами, без кружка. */
  link?: Readonly<{ href: string; label: string }> | null;
}>;

export type LinkFilterBarData = Readonly<{
  menus: readonly LinkFilterMenu[];
  /** «Сбросить»: когда выбран хоть один фильтр или поиск. */
  resetHref: string | null;
}>;

/** Выбранный вариант фильтра, если он не первый (первый — «Все …», «Любой срок», «Открытые», «По сроку шага»: значение по умолчанию). */
export function chosenOf(menu: LinkFilterMenu): Readonly<{ option: LinkFilterOption; clearHref: string }> | null {
  const [first] = menu.options;
  // Меню с несколькими выбранными (теги доски поступления, 04.12.2026) — один чип со всеми именами через запятую.
  const chosen = menu.options.filter((entry) => entry.selected && entry.key !== first?.key);
  if (!first || chosen.length === 0) return null;
  const option = chosen.length === 1 ? chosen[0] : { ...chosen[0], label: chosen.map((entry) => entry.label).join(", ") };
  return { option, clearHref: first.href };
}

/** Фильтры, где выбрано не значение по умолчанию: по ним чипы на странице, точка на кнопке «Фильтры» и «Сбросить». */
export const chosenMenus = (menus: readonly LinkFilterMenu[]) => menus.flatMap((menu) => {
  const entry = chosenOf(menu);
  return entry ? [{ menu, ...entry }] : [];
});

/** Адрес поиска: скрытые поля списка (вид, фильтры) и текст; пустое значение параметра не пишется. */
export function searchHref(action: string, name: string, text: string, hidden: Readonly<Record<string, string | null>>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(hidden)) if (value) params.set(key, value);
  const query = text.trim();
  if (query) params.set(name, query);
  const tail = params.toString();
  return tail ? `${action}?${tail}` : action;
}
