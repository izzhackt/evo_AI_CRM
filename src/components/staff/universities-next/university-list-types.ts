import type { ReactNode } from "react";

import type { LinkFilterMenu } from "../list-next/link-filters-model";

/** Карточка вуза в каталоге: только то, что на ней написано (карточка целиком в клиентский вид не уходит). */
export type UniversityCardData = Readonly<{
  id: string;
  name: string;
  /** «Шанхай, Китай»; страна и город, выбранные фильтром, не повторяются. `null` — писать нечего. */
  place: string | null;
  /** «8 программ» — сколько подходит под выбранные уровень и язык. */
  programs: string;
  /** Уровни программ, короткими словами; выбранный — первым. */
  levels: readonly string[];
  /** Страна вне единого списка: студенты карточку не видят. */
  hidden: boolean;
  /** Фото, собранное на сервере (`UniversityPhoto`): список фото и адреса остаются у сервера. */
  photo: ReactNode;
}>;

/** Переход из меню «…»: редкие страницы раздела. */
export type UniversityLink = Readonly<{ key: "countries" | "map" | "cities" | "rates" | "manage"; label: string; href: string }>;

export type UniversityListProps = Readonly<{
  cards: readonly UniversityCardData[];
  /** Сколько вузов в каталоге всего; `null` — каталог длиннее предела полного чтения. */
  total: number | null;
  /** «15 вузов» — сколько нашлось, когда что-то выбрано. */
  found: string | null;
  /** Пояснение за «?» шапки — только когда каталог длиннее предела полного чтения. */
  help: string | null;
  /** Одно на всю страницу, если так у каждой карточки: «Эти вузы не показываются студентам». */
  note: string | null;
  query: string;
  searchHidden: Readonly<Record<string, string | null>>;
  menus: readonly LinkFilterMenu[];
  order: LinkFilterMenu | null;
  links: readonly UniversityLink[];
  paging: Readonly<{ range: string; previousHref: string | null; nextHref: string | null }>;
  /** Нечего показать: причина и куда идти дальше. */
  empty: Readonly<{ title: string; description: string; action: Readonly<{ label: string; href: string }> | null }>;
  /** Каталог не прочитался: сообщение вместо фильтров и карточек. */
  failure?: ReactNode;
}>;
