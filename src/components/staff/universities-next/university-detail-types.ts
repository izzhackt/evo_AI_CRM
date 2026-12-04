import type { ReactNode } from "react";

import type { UniversityLevel } from "@/lib/platform-university-catalog";

export type ProgramView = Readonly<{
  id: string;
  title: string;
  /** Уровень словом («Бакалавриат»). */
  level: string;
  /** Ключ уровня: порядок и группы программ у вуза с длинным списком; на экран не выходит. */
  levelKey: UniversityLevel;
  duration: string | null;
  language: string | null;
  summary: string;
  sourceUrl: string;
}>;

export type UniversityDetailProps = Readonly<{
  name: string;
  /** «Малайзия · Johor Bahru · 3 программы». */
  place: string;
  programs: readonly ProgramView[];
  overview: string;
  websiteUrl: string;
  sourceUrl: string;
  verified: Readonly<{ dateTime: string; text: string }>;
  /** Фото с авторством: собирает сервер (`UniversityPhoto`). */
  photo: ReactNode;
  canManage: boolean;
  /** Бланки университета и «Предложить обновление» — только тому, кто управляет каталогом. */
  manage: Readonly<{ formsHref: string; editHref: string }> | null;
  /** Город и стоимость для кабинета студента (прежняя панель) — только у редактора. */
  children?: ReactNode;
}>;
