// Строки раздела «Оболочка кабинета (верхняя панель, меню, нижняя панель)» (владелец: срез «Главная, входящие, оболочка»), которых нет в общих словарях веба (src/lib/portal/i18n.ts).
// Файл ведёт только этот срез: другие срезы сюда не пишут, свои строки кладут в свой файл (таблица владельцев:
// docs/mobile/PLAN.md, «Волна 0 паритета»). В mobile-strings.ts он подключён один раз, там его не правят.
// Префикс ключей: `shell.*`. Закрывает G1, G2, G7, G8 аудита паритета 25.11.2026.
// Новый ключ добавляется в RU и в KY сразу: тип `ShellStringKey` не даст собрать KY без пары.
// Соглашение: каждая новая KY-строка получает в конце пометку `// KY: needs native proofreading`.

export const SHELL_RU = {
  // Нижняя панель-капсула (новый вид приложения, 30.11.2026): пять вкладок вместо трёх вкладок и меню ☰.
  "shell.tabChats": "Чаты",
  "shell.tabStudy": "Учёба",
  "shell.tabMore": "Ещё",
  // Оглавление «Учёба» (новый вид, 30.11.2026): карточка CSCA и строка английского.
  "shell.studyExam": "Экзамен {date}",
  "shell.studyToExam": "{unit} до экзамена",
  "shell.studyPlan": "План до экзамена",
  "shell.studyEnglishLessons": "Уроки английского",
  // Под этапом плана CSCA: что считается (темы с пройденным уроком, как плитка «Темы» раздела).
  "shell.studyTopicsDone": "Пройдено тем: {done} из {total}",
  // Оглавление «Учёба» (до 02.12.2026 - «Ещё»): сколько вузов в избранном у карточки «Университеты» (она ведёт в каталог, поэтому
  // счёт, а не «список»). Имя ключа осталось прежним.
  "shell.moreFavorites": "В избранном: {count}",
} as const;

export type ShellStringKey = keyof typeof SHELL_RU;

export const SHELL_KY: Readonly<Record<ShellStringKey, string>> = {
  "shell.tabChats": "Чаттар", // KY: needs native proofreading
  "shell.tabStudy": "Окуу",
  "shell.tabMore": "Дагы", // KY: needs native proofreading
  "shell.studyExam": "Экзамен: {date}", // KY: needs native proofreading
  "shell.studyToExam": "{unit} экзаменге чейин", // KY: needs native proofreading
  "shell.studyPlan": "Экзаменге чейинки план", // KY: needs native proofreading
  "shell.studyEnglishLessons": "Англис тили сабактары", // KY: needs native proofreading
  "shell.studyTopicsDone": "Өтүлгөн темалар: {total} ичинен {done}", // KY: needs native proofreading
  "shell.moreFavorites": "Тандалмаларда: {count}", // KY: needs native proofreading
};
