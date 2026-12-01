// Строки раздела «Главная» (владелец: срез «Главная, входящие, оболочка»), которых нет в общих словарях веба (src/lib/portal/i18n.ts).
// Файл ведёт только этот срез: другие срезы сюда не пишут, свои строки кладут в свой файл (таблица владельцев:
// docs/mobile/PLAN.md, «Волна 0 паритета»). В mobile-strings.ts он подключён один раз, там его не правят.
// Префикс ключей: `home.*`. Закрывает G18-G24 аудита паритета 25.11.2026.
// Новый ключ добавляется в RU и в KY сразу: тип `HomeStringKey` не даст собрать KY без пары.
// Соглашение: каждая новая KY-строка получает в конце пометку `// KY: needs native proofreading`.

export const HOME_RU = {
  /** Кружок на пилюле текущего шага в шапке (новый вид, 30.11.2026): «2 из 8». Читалка слышит полное «Шаг 2 из 8» из словаря веба. */
  "home.stepCount": "{n} из {total}",
  /** Короткая вкладка «Мой список» рядом с «Вузы» (новый вид): «Мои программы» не помещается в строку заголовка на телефоне. */
  "home.tabPrograms": "Программы",
} as const;

export type HomeStringKey = keyof typeof HOME_RU;

export const HOME_KY: Readonly<Record<HomeStringKey, string>> = {
  "home.stepCount": "{n}/{total}", // KY: needs native proofreading
  "home.tabPrograms": "Программалар", // KY: needs native proofreading
};
