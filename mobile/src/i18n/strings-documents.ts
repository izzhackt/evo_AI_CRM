// Строки срезов «Документы» и «Оплата» (M2), которых нет в общих словарях веба.
// Подключаются в mobile-strings.ts одной строкой-спредом. KY: needs native proofreading.

export const DOCS_RU = {
  "docs.pickTitle": "Как добавить файл",
  "docs.pickFiles": "Выбрать файл",
  "docs.pickPhoto": "Фото из галереи",
  "docs.pickCamera": "Снять камерой",
  "docs.pickCancel": "Отмена",
  "docs.cancelUpload": "Отменить загрузку",
  "docs.errorType": "Подходят только PDF, JPG, PNG и Word (.docx).",
  "docs.errorEmpty": "Файл пустой. Выберите другой.",
  "docs.errorPick": "Не удалось получить файл. Попробуйте ещё раз.",
  "docs.errorSession": "Сессия истекла. Войдите заново.",
  "docs.uploadCancelled": "Загрузка отменена.",
  "docs.resumeUpload": "Продолжить загрузку",
  "docs.cameraDenied": "Нет доступа к камере. Разрешите его в настройках телефона.",
  "docs.openSettings": "Открыть настройки",
  "docs.downloading": "Скачиваем…",
  "docs.downloadFailed": "Не удалось скачать файл. Повторите.",
  "docs.downloadUnavailable": "Файл сейчас недоступен. Попробуйте позже.",
  "docs.downloadForbidden": "Этот файл сейчас нельзя скачать. Если он нужен, напишите EVO.",
  "docs.emptyAction": "Написать EVO",
  "docs.progress": "Загружено {percent}%",
  // Новый вид «Документов» (30.11.2026): группа и подписи кольца, серая строка и имя круглой кнопки строки.
  "docs.groupMissing": "Не загружено",
  "docs.legendFix": "Нужно исправить",
  "docs.uploadedOn": "Загружен {date}",
  "docs.uploadAria": "Загрузить {name}",
  "docs.replaceAria": "Заменить {name}",
  // Правки QA нового вида (30.11.2026): срок документа в серой строке (слова те же, что у срока оплаты) и заголовок способов
  // в листе загрузки, когда файл уже есть.
  "docs.dueBy": "До {date}",
  "docs.overdue": "Просрочено, срок был {date}",
  "docs.replaceTitle": "Заменить файл",
} as const;

/** Ключи, которые намеренно пусты, пока не пришёл текст владельца (сейчас таких нет: «Как оплатить» читается с сервера). */
export const PENDING_OWNER_KEYS: readonly string[] = [];

export type DocsStringKey = keyof typeof DOCS_RU;

export const DOCS_KY: Readonly<Record<DocsStringKey, string>> = {
  "docs.pickTitle": "Файлды кантип кошуу",
  "docs.pickFiles": "Файл тандоо",
  "docs.pickPhoto": "Галереядан сүрөт",
  "docs.pickCamera": "Камерадан тартуу",
  "docs.pickCancel": "Жокко чыгаруу",
  "docs.cancelUpload": "Жүктөөнү токтотуу",
  "docs.errorType": "PDF, JPG, PNG жана Word (.docx) гана жарайт.",
  "docs.errorEmpty": "Файл бош. Башкасын тандаңыз.",
  "docs.errorPick": "Файлды алуу мүмкүн болгон жок. Дагы аракет кылыңыз.",
  "docs.errorSession": "Сессия бүттү. Кайра кириңиз.",
  "docs.uploadCancelled": "Жүктөө токтотулду.",
  "docs.resumeUpload": "Жүктөөнү улантуу",
  "docs.cameraDenied": "Камерага уруксат жок. Телефондун жөндөөлөрүнөн уруксат бериңиз.",
  "docs.openSettings": "Жөндөөлөрдү ачуу",
  "docs.downloading": "Жүктөп алып жатабыз…",
  "docs.downloadFailed": "Файл жүктөлүп алынган жок. Кайталаңыз.",
  "docs.downloadUnavailable": "Файл азыр жеткиликсиз. Кийинчерээк аракет кылыңыз.",
  "docs.downloadForbidden": "Бул файлды азыр жүктөп алууга болбойт. Керек болсо, EVO'го жазыңыз.",
  "docs.emptyAction": "EVO'го жазуу",
  "docs.progress": "Жүктөлдү: {percent}%",
  "docs.groupMissing": "Жүктөлө элек", // KY: needs native proofreading
  "docs.legendFix": "Оңдоо керек", // KY: needs native proofreading
  "docs.uploadedOn": "Жүктөлдү: {date}", // KY: needs native proofreading
  "docs.uploadAria": "{name} жүктөө", // KY: needs native proofreading
  "docs.replaceAria": "{name} алмаштыруу", // KY: needs native proofreading
  "docs.dueBy": "{date} чейин", // KY: needs native proofreading
  "docs.overdue": "Мөөнөтү өтүп кетти, мөөнөтү {date} болчу", // KY: needs native proofreading
  "docs.replaceTitle": "Файлды алмаштыруу", // KY: needs native proofreading
};
