/**
 * Единственное место, где машинное значение превращается в слово для человека.
 *
 * Правило V3: **ключ из базы не попадает на экран никогда.** Ни
 * `meeting_scheduled`, ни `preparation`, ни имя audit action. Не потому что
 * некрасиво, а потому что это машинный контракт, а не staff wording.
 *
 * Соответственно: **не добавляйте перевод по месту, в компоненте.** Второй
 * словарь разойдётся с первым, и никто не заметит. Добавляйте сюда.
 *
 * Возврат `null` означает «показывать нечего» — вызывающий просто ничего не
 * рисует. Сырой ключ не показывается даже как запасной вариант: это ровно тот
 * случай, ради которого файл и заведён.
 */

import type {
  PlatformAuditAction,
  PlatformAuditActorDisplayLabel,
  PlatformAuditResourceType,
} from "../platform-audit.ts";
import type {
  PlatformObligationCategory,
  PlatformObligationStatus,
} from "../platform-case-operations-contract.ts";
import type {
  PlatformDocumentReviewDecision,
  PlatformDocumentSlotStatus,
} from "../platform-private-documents.ts";
import { moneyInputWords } from "../money-input.ts";
import { PROFILE_FIELDS } from "../student-profile-fields.ts";
import { salesPipelineSteps, salesStage } from "../sales-pipeline-steps.ts";
import { shortPersonName } from "../../components/staff/queue/person-name.ts";
import { formatFullPhone } from "../phone-display.ts";
import { hasVisibleText } from "../visible-text.ts";
// Смена направления в «Журнале» и «Истории» (блок рядом с `journalActor`): названия направлений - тот же словарь, что у очереди, доски и дела.
import { DIRECTION_LABELS } from "../../components/staff/profile/admissions-view.ts";
import { parseCaseDirectionChange } from "../platform-case-direction-change.ts";
import { casePaymentLine, isCasePaymentAction, type CasePaymentDetail } from "../platform-case-payment-detail.ts";
import type { CaseDocumentDetail, CaseEventAuthor } from "../platform-case-history-detail.ts";
import { staffDirectionNote, studyCountryFromWebsiteValue, studyCountryName, studyCountryOptions } from "../study-countries.ts";
import { COMPANY_FACT_LIMITS } from "../ai-agents/company-facts.ts";

export function studentProfileFieldState(value: string): string | null {
  const labels: Record<string, string> = {
    extracted: "Предложение", needs_review: "Требует проверки",
    conflict: "Источники расходятся", confirmed: "Подтверждено",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

/**
 * Пометка к контакту из анкеты в «Сведениях» дела (телефон и почта студента,
 * когда клиента лида нет). Подтверждённое значение идёт без пометки; всё
 * остальное - предложение распознавания или значение с импорта, ещё не
 * сверенное с человеком, - называется одним словом, а не ключом состояния.
 * Здесь `null` значит «пометка не нужна», а не «неизвестное»: состояние,
 * которого словарь не знает, тоже «не подтверждено» (подтверждённым его не
 * назвать). На вкладке «Анкета» то же состояние зовётся «Требует проверки»:
 * там у каждого поля свой выбор действий, здесь - одно слово у значения.
 */
export function studentProfileContactNote(state: string): string | null {
  if (state === "confirmed") return null;
  return state === "conflict" ? "источники расходятся" : "не подтверждено";
}

export function studentProfileProposalState(value: string): string | null {
  const labels: Record<string, string> = {
    pending: "Ожидает решения", accepted: "Принято", rejected: "Отклонено",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

export function studentProfileFieldActionMessage(value: string): string | null {
  const labels: Record<string, string> = {
    saved: "Решение сохранено.",
    invalid: "Проверьте значение и повторите сохранение. Для пустого значения есть отдельное подтверждение.",
    forbidden: "Изменение анкеты недоступно. Проверьте доступ к делу.",
    stale: "Анкета изменилась. Обновите её и сверьте актуальное значение. Ваши правки сохранены на экране.",
    request_conflict: "Предыдущий запрос уже использован. Проверьте значение и повторите сохранение.",
    source_unavailable: "Исходная версия документа сейчас недоступна. Проверьте источник перед повторным подтверждением.",
    unavailable: "Результат сохранения не подтверждён. Повторите без изменений, чтобы проверить результат запроса.",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

export function studentProfileExportMessage(value: string): string | null {
  const labels: Record<string, string> = {
    pending: "Готовим файл… Не закрывайте страницу.",
    downloaded: "Файл готов. Скачивание начато.",
    unsaved: "Сначала сохраните или отмените правки полей. В файл должны попасть ваши актуальные решения.",
    saving: "Дождитесь завершения сохранения анкеты.",
    awaiting_snapshot: "Обновляем сохранённую анкету. Если ожидание затянулось, обновите анкету кнопкой ниже.",
    save_unconfirmed: "Результат последнего сохранения не подтверждён. Сначала проверьте его повторным сохранением без изменений.",
    draft_invalid: "Для черновика исправьте формат или длину уже подтверждённых полей.",
    unavailable_access: "Скачивание анкеты в этом режиме недоступно.",
    invalid_request: "Не удалось начать скачивание. Обновите анкету и попробуйте снова.",
    authentication_required: "Войдите в EVO заново, чтобы скачать анкету. Не закрывайте страницу с несохранёнными правками.",
    forbidden: "Скачивание недоступно. Проверьте доступ к делу.",
    access_changed: "Доступ к делу изменился. Обновите анкету и проверьте права на скачивание.",
    profile_changed: "Анкета изменилась. Обновите её и проверьте поля перед новым скачиванием. Ваши правки останутся на экране.",
    request_conflict: "Эта попытка уже использована. Проверьте анкету и начните новое скачивание кнопкой.",
    export_request_pending: "Предыдущая попытка ещё обрабатывается. Файл пока не получен; автоматического повтора не будет.",
    export_request_completed: "Эта попытка завершена. Для нового файла нажмите кнопку скачивания ещё раз.",
    profile_not_ready: "Исправьте указанные поля перед скачиванием.",
    export_unavailable: "Не удалось получить файл. Проверьте подключение и начните новую попытку кнопкой скачивания.",
    template_unavailable: "Шаблон анкеты временно недоступен. Попробуйте скачать позже.",
    render_failed: "Не удалось сформировать файл. Попробуйте скачать позже.",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

export function studentProfileExportIssue(value: string): string | null {
  const labels: Record<string, string> = {
    missing: "заполните обязательное поле",
    unconfirmed: "проверьте и подтвердите значение",
    conflict: "выберите верное значение из источников",
    invalid: "проверьте формат и длину значения",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

export const studentProfileFiles = {
  title: "Файлы анкеты", ready: "Анкета готова к финальному файлу", notReady: "Финальная анкета пока не готова",
  createFinal: "Сформировать финальную анкету", createDraft: "Сформировать черновик",
  explanation: "Формирование сохраняет отдельный файл. Затем его можно скачивать повторно без пересоздания.",
  draftExplanation: "В черновик попадут только подтверждённые поля с отметкой «Черновик».",
  retryRead: "Повторить чтение", refreshProfile: "Обновить анкету и историю", retry: "Повторить тот же запрос",
  reconcile: "Проверить сохранение", retryReconcile: "Повторить проверку", download: "Скачать файл",
  history: "Сохранённые файлы", older: "Более ранние файлы", empty: "Сохранённых файлов пока нет.",
  historical: "Предыдущая версия анкеты", current: "Текущая версия анкеты", draft: "Черновик", final: "Финальная анкета",
  review: "Что проверить перед формированием", noDownload: "Скачивание этого файла сейчас недоступно.",
  universityForm: "Бланк университета", filled: "Заполнен",
  formHistorical: "Предыдущая версия бланка или данных", formCurrent: "Актуальные бланк и данные",
} as const;

export const universityFormExport = {
  title: "Бланк университета",
  explanation: "Выберите заявление и опубликованный бланк. EVO заполнит его подтверждёнными данными анкеты и сохранит в общей истории файлов.",
  application: "Заявление", chooseApplication: "Выберите заявление", form: "Опубликованный бланк", chooseForm: "Выберите бланк",
  noApplications: "Нет заявлений.", addApplication: "Добавить вуз",
  noCatalog: "Заявление не связано с университетом из каталога. Укажите эту связь в заявлении, затем обновите список.",
  noForms: "Для этого университета пока нет опубликованных бланков. Попросите ответственного сотрудника проверить и опубликовать бланк.",
  noMoreForms: "На этой странице бланков нет. Вернитесь к началу списка или обновите его.",
  loading: "Загружаем опубликованные бланки…", checking: "Проверяем выбранный бланк и версию анкеты…",
  loadFailed: "Не удалось загрузить бланки. Проверьте подключение и повторите загрузку.",
  refresh: "Обновить список бланков", retry: "Повторить загрузку", next: "Следующие бланки", first: "К началу списка",
  mappingChanged: "Публикация бланка изменилась. Обновите список и выберите актуальный бланк.",
  profileChanged: "Версия анкеты изменилась. Обновите анкету и историю перед формированием.",
  profileMissing: "Сохранённая анкета сейчас недоступна. Обновите анкету и историю.",
  createFinal: "Сформировать заполненный бланк", createDraft: "Черновик бланка",
  ready: "Проверим обязательные поля выбранного бланка при формировании. Незаполненные поля общей анкеты, не нужные этому бланку, не мешают.",
  draft: "Черновик содержит только подтверждённые данные и отметку «Черновик». Подпись, согласие и фото заполняются вручную.",
  uncertain: "Сначала проверьте исходную попытку кнопкой «Повторить тот же запрос» выше. Новое формирование пока недоступно.",
} as const;

export function studentProfileFileState(value: string): string | null {
  const labels: Record<string, string> = {
    pending: "Формирование не завершено", stored_unverified: "Файл ожидает проверки сохранения",
    ready: "Сохранён", unknown: "Сохранение пока не подтверждено", failed: "Файл не сформирован",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

export function studentProfileFileMessage(value: string): string | null {
  const labels: Record<string, string> = {
    loading: "Загружаем историю файлов…", creating: "Формируем и сохраняем файл… Не закрывайте страницу.",
    reconciling: "Проверяем сохранённый файл…", downloading: "Получаем сохранённый файл…",
    downloaded: "Скачивание сохранённого файла начато.", ready: "Файл сохранён. Теперь его можно скачать.",
    pending: "Запрос сохранён, но файл ещё не готов. Проверьте сохранение кнопкой в истории. Автоматического повтора не будет.",
    unknown: "Ответ не подтверждён. Повторите тот же запрос: EVO проверит исходную попытку, не создавая новую.",
    unresolved: "В истории есть незавершённое формирование. Проверьте его сохранение; новый файл создаётся только отдельной командой.",
    workspace_changed: "Анкета изменилась. Обновите анкету и историю перед формированием. Правки на экране останутся.",
    source_changed: "Данные изменились. Обновите анкету и историю, затем проверьте поля.",
    source_unavailable: "Один из источников сейчас недоступен. Проверьте документы дела.",
    request_conflict: "Запрос не совпал с исходной попыткой. Обновите историю перед новым формированием.",
    export_unavailable: "Не удалось подтвердить результат. Проверьте подключение и используйте предложенную проверку.",
    artifact_pending: "Файл ещё не готов. Проверьте исходную попытку, не создавая новую.",
    template_unavailable: "Шаблон временно недоступен. Файл не сформирован.",
    integrity_failed: "Проверка файла не пройдена. Скачивание остановлено; проверьте сохранение.",
    export_failed: "Файл не сформирован. Проверьте анкету перед новой попыткой.",
    storage_unavailable: "Хранилище временно недоступно. Сохранение файла пока не подтверждено.",
    invalid_request: "Не удалось принять запрос. Обновите анкету и историю.",
    profile_not_ready: "Проверьте поля анкеты перед формированием файла.",
    form_not_ready: "Проверьте обязательные поля и настройку бланка перед заполнением.",
  };
  return Object.hasOwn(labels, value) ? labels[value] : studentProfileExportMessage(value);
}

/** Coverage conflicts are operational instructions, never raw database keys. */
export function coverageConflictLabel(value: string): string | null {
  const labels: Record<string, string> = {
    assignment_changed: "Назначение куратора изменилось. Проверьте актуального владельца дела.",
    original_curator_unavailable: "Прежний куратор сейчас недоступен для возврата.",
    task_reassigned: "Исполнителя задачи меняли отдельно. Сначала согласуйте её возврат.",
    original_assignee_unavailable: "Прежний исполнитель задачи сейчас недоступен.",
    unrelated_assignee: "Задача назначена другому куратору. Сначала проверьте исполнителя.",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

/** Каноническая стадия `platform` sales workflow. */
const LEAD_STAGE: Record<string, string> = Object.fromEntries(
  salesPipelineSteps().filter((step) => step.key !== "handed_off").map((step) => [step.key, step.label.charAt(0).toLowerCase() + step.label.slice(1)]),
);

/**
 * Канонический статус `platform.university_applications`. `preparation` — «вариант», как первый шаг пути заявки
 * (решение владельца 28.09, `APPLICATION_PATH_STEPS`): одно слово для статуса на «Обзоре», в бейдже и на «Вузах»
 * (до 25.11 «Обзор» писал «готовится», а «Вузы» — «вариант»).
 */
const APPLICATION_STATUS: Record<string, string> = {
  preparation: "вариант",
  ready: "готова к подаче",
  submitted: "подана",
  under_review: "на рассмотрении",
  offer: "получен оффер",
  rejected: "отказ вуза",
  enrolled: "зачислен",
  withdrawn: "отозвана",
  closed: "закрыта",
};

/** Канонический статус `platform.visa_cases`. */
const VISA_STATUS: Record<string, string> = {
  not_required: "не требуется",
  not_started: "не начата",
  docs: "собираются документы",
  appointment: "назначена запись",
  submitted: "подана",
  approved: "одобрена",
  rejected: "отказ",
  closed: "закрыта",
};

/** Human labels for supported visa display kinds. */
const VISA_KIND: Record<string, string> = {
  visa_case: "Визовое дело",
  "Визовое дело": "Визовое дело",
};

/** Канонический статус `platform.student_cases`. */
const CASE_STATUS: Record<string, string> = {
  pending: "ожидает начала",
  active: "в работе",
  closed: "закрыт",
};

/**
 * Published OZO lifecycle plus its two pre-lifecycle bridge states. The
 * database column deliberately remains non-empty free text, so other valid
 * values use one neutral Student-safe label below instead of leaking a key.
 */
const STUDENT_OPERATIONAL_STAGE: Record<string, string> = {
  contract_confirmed: "договор подтверждён",
  admissions_handoff: "передано в приёмную",
  intake: "приём дела",
  profile_and_route: "выбор программы",
  documents: "сбор документов",
  applications: "подача заявок в университеты",
  decisions: "решения университетов",
  visa_and_predeparture: "виза и подготовка к отъезду",
  arrival_and_adaptation: "поездка и прибытие",
  completed: "поступление завершено",
  closed: "дело закрыто",
};

const CUSTOM_STUDENT_OPERATIONAL_STAGE = "индивидуальный этап сопровождения";

// OTH-1 «Воронка поступления»: слова шагов — в файлах направлений `src/content/pipelines/admissions/*.json`
// (`admissions-pipeline-steps.ts`, `stageLabel`), здесь только названия двух вкладок доски.
const ADMISSIONS_PIPELINE_TAB: Record<"admission" | "visa", string> = {
  admission: "Поступление",
  visa: "Виза и выезд",
};

// OTH-5 «Переписка по делу»: await mark per conversation. «Без отметки»
// renders no Pill at all (state, not a fourth colored value) — see
// CaseChatThread.tsx.
const CASE_CHAT_AWAIT_STATE: Record<string, string> = {
  none: "Без отметки",
  needs_reply: "Нужен ответ",
  awaiting_student: "Ждём студента",
};

// Э5 «Переписки» (27.09.2026): подписи видимого переключателя состояния в
// шапке переписки. Третье состояние — действие «ответ не требуется», короче.
const CASE_CHAT_AWAIT_CHOICE: Record<string, string> = {
  needs_reply: "Нужен ответ",
  awaiting_student: "Ждём студента",
  none: "Не требуется",
};

// PORT-5b «Запрос консультации» (миграция 197): состояние запроса из
// кабинета студента в очереди «Заявки».
const PORTAL_CONSULTATION_STATUS: Record<string, string> = {
  requested: "Ожидает",
  handled: "Обработано",
};

// Plan §9: «Не загружен / На проверке / Нужно исправить / Принят». The
// server enum keeps its fifth, honest state («Отклонён») — the plan's list
// names the common path, not an exhaustive prohibition (unified workflow S6).
const DOCUMENT_SLOT_STATUS: Record<PlatformDocumentSlotStatus, string> = {
  required: "Не загружен",
  submitted: "На проверке",
  approved: "Принят",
  correction_required: "Нужно исправить",
  rejected: "Отклонён",
};

// Same three words as the slot status above («принят» / «нужно исправить» /
// «отклонён»), lowercase: this dictionary is read mid-sentence
// («Паспорт — принят» in the case feed, `caseDocumentReviews` in
// case-work-view.ts), where a mid-sentence capital would misread as a typo,
// not emphasis.
const DOCUMENT_REVIEW_DECISION: Record<PlatformDocumentReviewDecision, string> = {
  approved: "принят",
  correction_required: "нужно исправить",
  rejected: "отклонён",
};

const PAYMENT_OBLIGATION_STATUS: Record<PlatformObligationStatus, string> = {
  pending: "ожидает оплаты",
  partially_paid: "оплачено частично",
  paid: "оплачено",
  overdue: "просрочено",
};

const PAYMENT_OBLIGATION_CATEGORY: Record<PlatformObligationCategory, string> = {
  evo_service_fee: "услуги EVO",
  third_party_cost: "сторонние расходы",
};

/**
 * Каноническое состояние `platform.case_tasks`.
 *
 * `overdue` в базе нет — это открытая задача, у которой срок уже прошёл.
 * Слово всё равно живёт здесь: состояния одной и той же задачи, разъехавшиеся
 * по двум местам, — это и есть второй словарь.
 */
const TASK_STATUS: Record<string, string> = {
  open: "в работе",
  in_progress: "в работе",
  blocked: "заблокирована",
  done: "выполнена",
  completed: "выполнена",
  cancelled: "отменена",
  overdue: "просрочена",
};

/** Отметка важности задачи в «Календаре» (15.11.2026): словом — только срочная; обычная и низкая не отмечаются. */
const TASK_PRIORITY_MARK: Record<string, string> = {
  urgent: "срочно",
};

/**
 * Product-level document state. The profile intentionally has only two; it
 * is a data attribute of the row, not a word — the row's word is the slot status.
 */
export type DocumentPresence = "absent" | "present";

/** Canonical finance-stop target; labels are shared by input and read views. */
const FINANCE_BLOCKED_ACTION = {
  application_submission: "Подача заявки в университет",
  document_processing: "Обработка документов",
  visa_submission: "Подача на визу",
  case_progression: "Дальнейшее движение дела",
} as const;

export const financeBlockedActionOptions = Object.entries(FINANCE_BLOCKED_ACTION).map(
  ([value, label]) => ({ value, label }),
);

/**
 * Страна заявки: код ISO-3166-1 alpha-2 → русское название. Здесь только
 * страны единого списка продукта (`study-countries.json`, решение владельца
 * 16.10.2026). Неизвестный код не рисуется: `lookup` вернёт `null`, и
 * вызывающий ничего не показывает.
 */
const COUNTRY: Record<string, string> = Object.fromEntries(
  studyCountryOptions("ru").map(({ code, label }) => [code, label]),
);

/**
 * Ступень обучения университетской заявки: машинный ключ → слово. Ключи —
 * канонический словарь продукта; в схеме второго словаря нет, колонка —
 * тот же свободный TEXT, что и `student_cases.target_degree`. Неизвестный
 * ключ не рисуется.
 */
const DEGREE: Record<string, string> = {
  foundation: "Фаундейшн",
  language: "Языковые курсы",
  diploma: "Диплом",
  bachelor: "Бакалавриат",
  master: "Магистратура",
  phd: "Докторантура",
};

/** Роль: три фиксированные роли EVO. */
const ROLE: Record<string, string> = {
  admin: "администратор",
  sales: "продажи",
  admissions: "приёмная",
};

/** Откуда пришёл лид; source keys are still an open product dictionary. */
const SOURCE: Record<string, string> = {
  whatsapp: "WhatsApp",
  whatsapp_manual: "WhatsApp (вручную)",
  instagram: "Instagram Direct",
  website: "сайт",
  platform_application: "Портал",
  /** Миграция 281: клиент добавлен поступлением без отдела продаж (в том числе импорт из amoCRM). */
  admissions_direct: "добавлен поступлением",
  /** Миграция 417: студент Портала без сопровождения записался на бесплатный урок «Китайского» (код — CHINESE_LESSON_SOURCE_KEY). */
  chinese_lesson: "Китайский: урок",
  /** Студент Портала без сопровождения записался на курс китайского (31.12.2026). */
  chinese_course: "Китайский: курс",
  referral: "по рекомендации",
  office: "встреча в офисе",
  phone_call: "звонок",
  other: "другой источник",
};
/** Коды источников со словом: по ним же поиск доски в базе (`platform_private.sales_search_source_word`). */
export const LEAD_SOURCE_KEYS: readonly string[] = Object.freeze(Object.keys(SOURCE));

/**
 * Событие канонического audit journal, вида `объект.действие`.
 *
 * Собирается из двух половин, а не из полного списка: полных строк два
 * десятка, они множатся, и забытая строка утекла бы на экран сырым ключом.
 */
type Gender = "m" | "f" | "n";

const EVENT_OBJECT: Record<string, Readonly<{ word: string; gender: Gender }>> = {
  lead: { word: "Лид", gender: "m" },
  sales_lead: { word: "Лид", gender: "m" },
  student_case: { word: "Дело", gender: "n" },
  application: { word: "Заявка", gender: "f" },
  visa_milestone: { word: "Визовая веха", gender: "f" },
  task: { word: "Задача", gender: "f" },
  message: { word: "Сообщение", gender: "n" },
  conversation: { word: "Диалог", gender: "m" },
  finance_stop: { word: "Финансовый стоп", gender: "m" },
  handoff: { word: "Передача в приёмную", gender: "f" },
  sales_admissions: { word: "Передача в приёмную", gender: "f" },
  gate_evidence: { word: "Основание передачи", gender: "n" },
  ai_proposal: { word: "Предложение ИИ", gender: "n" },
};

/**
 * Глагол в трёх родах.
 *
 * Без этого получается «Задача заведён»: склейка объекта и глагола выглядит
 * дешёвым приёмом ровно до первого женского рода. Полный список строк вида
 * «объект.действие» держать нельзя — их два десятка и они множатся, а забытая
 * строка утечёт на экран сырым ключом.
 */
const EVENT_VERB: Record<string, Readonly<{ m: string; f: string; n: string }> | string> = {
  created: { m: "заведён", f: "заведена", n: "заведено" },
  activated: { m: "активирован", f: "активирована", n: "активировано" },
  completed: { m: "выполнен", f: "выполнена", n: "выполнено" },
  cancelled: { m: "отменён", f: "отменена", n: "отменено" },
  received: { m: "получен", f: "получена", n: "получено" },
  asserted: { m: "поставлен", f: "поставлена", n: "поставлено" },
  released: { m: "снят", f: "снята", n: "снято" },
  handed_off: { m: "выполнен", f: "выполнена", n: "выполнено" },
  handoff_override: { m: "выполнен в обход", f: "выполнена в обход", n: "выполнено в обход" },
  ownership_transferred: { m: "передан другой роли", f: "передана другой роли", n: "передано другой роли" },
  // Эти не согласуются с родом: подлежащее в них своё.
  workflow_updated: "— стадия изменена",
  next_action_updated: "— следующее действие изменено",
};

// Только собственные ключи таблицы: `constructor`, `toString`, `__proto__` - не слова, а null.
const lookup = (table: Record<string, string>, value: string | null | undefined) =>
  value == null ? null : (Object.hasOwn(table, value) ? table[value] : null);

export const leadStage = (v: string | null | undefined) => lookup(LEAD_STAGE, v);

/**
 * «Отказ» в «Отчёте продаж» (307, слова владельца 18.10): вид отметки словом чипа.
 * Ключ (`partial`, `unpaid`) на экран не выходит; неизвестный вид - `null`, чипа нет.
 */
const SALES_WITHDRAWAL_WORD: Record<string, string> = {
  partial: "Отказ, оплачено частично",
  unpaid: "Отказ, без оплаты",
};
export const salesWithdrawalWord = (v: string | null | undefined) => lookup(SALES_WITHDRAWAL_WORD, v);

/** Выбор в окне «Убрать»: что человек успел до ухода. */
const SALES_WITHDRAWAL_CHOICE: Record<string, string> = {
  partial: "Оплатил частично",
  unpaid: "Не оплатил",
};
export const salesWithdrawalChoice = (v: string | null | undefined) => lookup(SALES_WITHDRAWAL_CHOICE, v);

/** Итог команды «Убрать» / «Вернуть» словами; `saved` и `idle` сообщения не имеют. */
const SALES_WITHDRAWAL_MESSAGE: Record<string, string> = {
  invalid: "Проверьте выбор и заметку: до 500 символов в одной строке.",
  forbidden: "Нет доступа к этому действию.",
  stale: "Запись изменил другой сотрудник. Обновите страницу и повторите.",
  request_conflict: "Этот запрос уже использован. Обновите страницу перед повтором.",
  archived: "Запись в архиве. Сначала верните её из архива.",
  unavailable: "Не удалось сохранить. Проверьте подключение и повторите.",
};
export const salesWithdrawalMessage = (v: string | null | undefined) => lookup(SALES_WITHDRAWAL_MESSAGE, v);

/** Что сказать читалке после сохранения: запись убрана или возвращена. */
const SALES_WITHDRAWAL_SAVED: Record<string, string> = {
  withdraw: "Запись убрана из продаж.",
  withdraw_undo: "Запись возвращена в продажи.",
};
export const salesWithdrawalSaved = (v: string | null | undefined) => lookup(SALES_WITHDRAWAL_SAVED, v);
export const applicationStatus = (v: string | null | undefined) => lookup(APPLICATION_STATUS, v);

/**
 * Путь вуза дела на «Вузах и программах» (Э8.2, решение владельца 28.09):
 * «вариант → заявка подана → решение». Шаг — по статусу заявки; отозванная
 * и закрытая заявки с пути сходят (шага нет, остаётся слово статуса).
 */
export const APPLICATION_PATH_STEPS = ["вариант", "заявка подана", "решение"] as const;
const APPLICATION_PATH_STEP: Readonly<Record<string, 0 | 1 | 2>> = {
  preparation: 0, ready: 0, submitted: 1, under_review: 1, offer: 2, rejected: 2, enrolled: 2,
};
/** Слово текущего шага: у поданной — название шага пути, иначе — слово статуса (у `preparation` оно и есть «вариант»). */
const APPLICATION_PATH_WORD: Readonly<Record<string, string>> = { submitted: "заявка подана" };
export function applicationPathStep(value: string | null | undefined): 0 | 1 | 2 | null {
  return value == null ? null : APPLICATION_PATH_STEP[value] ?? null;
}
export function applicationPathWord(value: string | null | undefined): string | null {
  return value == null ? null : APPLICATION_PATH_WORD[value] ?? applicationStatus(value);
}
export function allDayDate(value: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  return `${match[3]}.${match[2]}.${match[1]}`;
}
export const visaStatus = (v: string | null | undefined) => lookup(VISA_STATUS, v);
export const visaKind = (v: string | null | undefined) => lookup(VISA_KIND, v);
export const caseStatus = (v: string | null | undefined) => lookup(CASE_STATUS, v);
export function studentOperationalStage(
  value: string | null | undefined,
): string | null {
  const normalized = value?.trim();
  if (!normalized) return null;
  return lookup(STUDENT_OPERATIONAL_STAGE, normalized) ??
    CUSTOM_STUDENT_OPERATIONAL_STAGE;
}
export const taskStatus = (v: string | null | undefined) => lookup(TASK_STATUS, v);
export const taskPriorityMark = (v: string | null | undefined) => lookup(TASK_PRIORITY_MARK, v);
export const admissionsPipelineTab = (v: "admission" | "visa") => ADMISSIONS_PIPELINE_TAB[v];
export const caseChatAwaitState = (v: string | null | undefined) => lookup(CASE_CHAT_AWAIT_STATE, v);
export const caseChatAwaitChoice = (v: string | null | undefined) => lookup(CASE_CHAT_AWAIT_CHOICE, v);
/**
 * Те же три сегмента на узкой переписке (телефон, чек-лист 23.11): «Ждём студента» переносилось на две строки, и
 * сегменты были разной высоты. Полное слово остаётся именем кнопки для читалки.
 */
const CASE_CHAT_AWAIT_CHOICE_SHORT: Record<string, string> = {
  needs_reply: "Нужен ответ",
  awaiting_student: "Ждём",
  // Видимое слово входит в имя кнопки (WCAG 2.5.3): «Не нужен» было бы другим словом, чем «Не требуется».
  none: "Не требуется",
};
export const caseChatAwaitChoiceShort = (v: string | null | undefined) => lookup(CASE_CHAT_AWAIT_CHOICE_SHORT, v);

/** «Воронка продаж» (чек-лист 23.11): пустой поиск и ссылка на лида, которого на доске нет. */
export const pipelineWords = {
  noResults: (query: string, filtered: boolean) => filtered ? `По запросу «${query}» с выбранными фильтрами лидов нет` : `По запросу «${query}» лидов нет`,
  // Выбран этап, на нём пусто, а лиды по запросу есть — на других этапах (27.11.2026: «лидов нет» без слов об этапе было ложью).
  noResultsInStage: (query: string, filtered: boolean) => filtered ? `На этом этапе по запросу «${query}» с выбранными фильтрами лидов нет` : `На этом этапе по запросу «${query}» лидов нет`,
  noResultsInStages: (query: string, filtered: boolean) => filtered ? `На отмеченных этапах по запросу «${query}» с выбранными фильтрами лидов нет` : `На отмеченных этапах по запросу «${query}» лидов нет`,
  showAllStages: "Показать все этапы",
  nothingTicked: "Ни один этап не отмечен.",
  unsortedNarrowed: "У неразобранных лидов нет ответственного и срока: с этими фильтрами их не видно.",
  closedNarrowed: "Поиск, срок и ответственный среди «Проваленных» не работают, поэтому их колонки сейчас нет.",
  resetSearch: (filtered: boolean) => filtered ? "Сбросить поиск и фильтры" : "Сбросить поиск",
  foundHanded: "Найдены среди переданных",
  // Переданный лид на доске есть (этап «Переданы»), поэтому «передан» среди причин не называем.
  leadMissing: "Лид не найден на доске — возможно, закрыт или ссылка устарела.",
  leadFiltered: "Лид не подходит под поиск или фильтры.",
  closedLink: "Закрытые",
  showAll: "Показать всю доску",
} as const;
export const portalConsultationStatus = (v: string | null | undefined) =>
  lookup(PORTAL_CONSULTATION_STATUS, v);
export const documentSlotStatus = (v: string | null | undefined) =>
  lookup(DOCUMENT_SLOT_STATUS, v);
export const documentReviewDecision = (v: string | null | undefined) =>
  lookup(DOCUMENT_REVIEW_DECISION, v);
export const paymentObligationStatus = (v: string | null | undefined) =>
  lookup(PAYMENT_OBLIGATION_STATUS, v);
export const paymentObligationCategory = (v: string | null | undefined) =>
  lookup(PAYMENT_OBLIGATION_CATEGORY, v);
export const financeBlockedAction = (v: string | null | undefined) =>
  lookup(FINANCE_BLOCKED_ACTION, v);
export const country = (v: string | null | undefined) => lookup(COUNTRY, v);
export const degree = (v: string | null | undefined) => lookup(DEGREE, v);

// --- Маршрут дела в строках и карточках: страна, ступень, программа, набор ----
// `student_cases.target_country`, `target_degree`, `program_direction` и `intake` —
// свободный TEXT, и пути записи кладут туда разное. Страна — код списка продукта
// (`CN`: «Добавить студента», импорт amoCRM 281, «Отчёт продаж» 307) или
// значение формы сайта у старых дел из анкеты (`China`, 177). Ступень — слово
// продукта («Бакалавриат»), ключ (`bachelor`) кладёт базовый чек-лист (179).
// Набор — свободный текст («сентябрь 2027», «Осень 2027»). На экран идёт
// слово: ключ и код переводятся, записанное человеком остаётся как есть,
// машинное значение без перевода не рисуется (`null`).

/** Прежние значения формы сайта (до 282), которых нет в едином списке стран; приёмник их по-прежнему принимает. */
const LEGACY_WEBSITE_COUNTRY: Record<string, string> = {
  Europe: "Европа", "United Kingdom": "Великобритания", Netherlands: "Нидерланды", France: "Франция", Cyprus: "Кипр",
};

/**
 * Страна из формы сайта по-русски: `China` → «Китай» по единому списку стран
 * (`study-countries.json`), `Undecided` → «Пока не решил», прежние значения
 * формы (`Germany`) — своим словом. Остальное — `null`.
 */
export function websiteCountry(value: string | null | undefined): string | null {
  if (value == null) return null;
  const code = studyCountryFromWebsiteValue(value);
  return (code === null ? null : studyCountryName(code, "ru")) ?? lookup(LEGACY_WEBSITE_COUNTRY, value);
}

/**
 * Английские названия, которые одобрение анкеты (177) писало в страну дела и которых нет ни в едином списке, ни в
 * прежней форме сайта (там Чехия — `Czechia`).
 */
const LEGACY_CASE_COUNTRY: Record<string, string> = {
  "Czech Republic": "Чехия", Spain: "Испания", Hungary: "Венгрия",
};

/** Машинный ключ: одно латинское слово строчными, можно через `_` (`bachelor`, `foundation_year`). */
const MACHINE_KEY = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;
const MONTH_NOMINATIVE = [
  "январь", "февраль", "март", "апрель", "май", "июнь",
  "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
] as const;

function caseText(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

/**
 * Страна дела: код (`CN`), значение формы сайта (`China`) и прежнее название
 * из анкеты (`Czech Republic`) → слово; страна,
 * записанная по-русски, остаётся как есть. Неизвестный код или английское
 * название — `null`.
 */
export function caseCountry(value: string | null | undefined): string | null {
  const text = caseText(value);
  if (text === null) return null;
  return country(text) ?? websiteCountry(text) ?? lookup(LEGACY_CASE_COUNTRY, text)
    ?? (/\p{Script=Cyrillic}/u.test(text) ? text : null);
}

/**
 * Ступень дела: ключ (`bachelor`, `Bachelor`) → «Бакалавриат»; записанное
 * слово («Колледж / диплом») остаётся; другой машинный ключ — `null`.
 */
export function caseDegree(value: string | null | undefined): string | null {
  const text = caseText(value);
  if (text === null) return null;
  return degree(text) ?? degree(text.toLowerCase()) ?? (MACHINE_KEY.test(text) ? null : text);
}

/**
 * Программа дела (`program_direction`): свободный текст поля «Программа».
 * Код направления (`CN`, `EUROPE`) — не программа: рядом со страной он
 * только повторил бы её, поэтому не рисуется.
 */
export function caseProgram(value: string | null | undefined): string | null {
  const text = caseText(value);
  if (text === null) return null;
  return Object.hasOwn(DIRECTION_LABELS, text) ? null : text;
}

/**
 * Набор дела: свободный текст («сентябрь 2027», «Осень 2027») как записан;
 * машинный месяц или дата (`2027-09`, `2027-09-01`) → «сентябрь 2027».
 */
export function caseIntake(value: string | null | undefined): string | null {
  const text = caseText(value);
  if (text === null) return null;
  const month = /^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/u.exec(text);
  return month ? `${MONTH_NOMINATIVE[Number(month[2]) - 1]} ${month[1]}` : text;
}

/**
 * Сезон набора анкеты (`intakeSeason`: spring…undecided). Те же слова, что у
 * анкеты (`APPLICATION_LABELS`) и у записи дела при одобрении (177/180), кроме
 * «undecided»: там в `student_cases.intake` исторически «Сезон не определён»,
 * на экране — «Пока не определился», как в самой анкете. Неизвестный ключ не
 * рисуется.
 */
const INTAKE_SEASON: Record<string, string> = {
  spring: "Весна",
  summer: "Лето",
  autumn: "Осень",
  winter: "Зима",
  undecided: "Пока не определился",
};
export const intakeSeason = (v: string | null | undefined) => lookup(INTAKE_SEASON, v);
export const role = (v: string | null | undefined) => lookup(ROLE, v);
export const source = (v: string | null | undefined) => lookup(SOURCE, v);
/**
 * Имя лида, который завела телефония по звонку с неизвестного номера: база называет его «Звонок » и маска номера
 * («Звонок +996 ••• 12 46 64», при номере без кода страны — «Звонок ••••4521», миграция 300). Слово «Звонок» там
 * не имя, а происхождение, и рядом оно уже стоит источником («Заявки», «Сегодня»), поэтому экраны пишут
 * «Номер +996 ••• 12 46 64» — одинаково везде. Имя, которое сотрудник уже поменял («Звонок родителей»),
 * и лиды других источников остаются как есть: узнаётся только то, что записала сама база.
 */
const UNKNOWN_CALLER = /^Звонок (\+\d{1,3} ••• \d{1,2}(?: \d{2})*|••••\d{4})$/u;
/** Полный номер вместо маски имени («+996 ••• 12 46 64», «••••4521»), если хвост маски — последние цифры номера клиента; иначе null. */
function fullPhoneForMask(mask: string, phone: string | null | undefined): string | null {
  const full = formatFullPhone(phone);
  // Цифры после последней точки маски: «12 46 64» или «4521».
  const maskTail = mask.slice(mask.lastIndexOf("•") + 1).replace(/\D/gu, "");
  return full !== null && maskTail !== "" && (phone ?? "").replace(/\D/gu, "").endsWith(maskTail) ? full : null;
}
/**
 * Имя, как его записала база для неизвестного номера, → «Номер …»; любое другое имя — без изменений. Источник лида экран не
 * знает (задача) — работает по одному имени. Решение владельца 09.12.2026: номер — целиком. Имя в базе остаётся с маской,
 * поэтому, если у экрана есть номер клиента (строка лида, которую сотрудник и так читает), маска заменяется полным
 * «Номер +996 700 12 46 64» — но только если хвост маски совпал с последними цифрами номера: чужой номер имени не подставить.
 */
export function callerDisplayName(name: string, phone?: string | null): string {
  const match = UNKNOWN_CALLER.exec(name);
  if (!match) return name;
  return `Номер ${fullPhoneForMask(match[1], phone) ?? match[1]}`;
}
/** Заглушка, которую база пишет клиенту WhatsApp без имени в профиле: «WhatsApp +996 ••• 12 46 64» или «WhatsApp ••••4664» (278). */
const WHATSAPP_PLACEHOLDER = /^WhatsApp (\+\d{1,3} ••• \d{1,2}(?: \d{2})*|••••\d{4})$/u;
/**
 * То же для лида с известным источником: переименовываются только лиды из звонков (`phone_call`). Заглушка клиента WhatsApp
 * тоже пишется с полным номером, если он передан; без номера или с чужим номером имя остаётся как есть.
 * Имя из одних невидимых знаков — не имя: вместо него номер теми же словами, а без номера — «Без имени».
 */
export function leadDisplayName(source: string | null | undefined, name: string, phone?: string | null): string {
  if (!hasVisibleText(name)) {
    const number = formatFullPhone(phone) ?? phone?.trim();
    return number ? `${source === "whatsapp" ? "WhatsApp" : "Номер"} ${number}` : "Без имени";
  }
  if (source === "phone_call") return callerDisplayName(name, phone);
  const placeholder = WHATSAPP_PLACEHOLDER.exec(name);
  const full = placeholder ? fullPhoneForMask(placeholder[1], phone) : null;
  return full ? `WhatsApp ${full}` : name;
}

/**
 * Источник под подписью «Источник» (Lead 360, Э8.4): «Источник: другой», а не
 * «другой источник» — выбор менеджера тот же, слово «источник» уже в подписи.
 */
export const sourceUnderLabel = (v: string | null | undefined) => (v === "other" ? "другой" : source(v));

/** «application.created» → «Заявка заведена». Неизвестное — `null`. */
export function eventLabel(transition: string | null | undefined): string | null {
  if (!transition) return null;
  const dot = transition.indexOf(".");
  if (dot < 0) return null;
  const object = EVENT_OBJECT[transition.slice(0, dot)];
  if (!object) return null;
  const verb = EVENT_VERB[transition.slice(dot + 1)];
  if (!verb) return object.word;
  return typeof verb === "string"
    ? `${object.word} ${verb}`
    : `${object.word} ${verb[object.gender]}`;
}

export function personState(input: {
  hasCase: boolean;
  caseStatus: string | null;
  leadStage: string | null;
}): string {
  // Два состояния человека и всё. Стадия живёт в воронке, где по ней
  // работают; в шапке профиля она ничего не решает.
  return input.hasCase ? "Студент" : "Лид";
}

/**
 * Ступени воронки поступления.
 *
 * Это не перевод ключа базы, а одно слово на одну величину. Оно живёт здесь по
 * той же причине, что и остальные: на главной та же величина стоит в трёх
 * местах — на карточке, внутри фигуры и в легенде графика, — и три раза была
 * названа по-разному («Передано в приёмную», «Переданы», «Переданы»). Три
 * слова читаются как три величины.
 *
 * Слова короткие намеренно: в узкой колонке подпись стоит слева от фигуры и
 * длиннее ~170 единиц заезжает на саму ступень.
 *
 * «Дошли до заявки» считает людей, а не заявки: у одного кейса заявок бывает
 * несколько, и счёт заявок вылез бы за верхнюю ступень воронки.
 */
export const FUNNEL_STEP = {
  leads: "Лиды",
  qualified: "Квалифицированы",
  handed: "Переданы",
} as const;

// Этапы продаж — слова колонок доски — в файле `src/content/pipelines/sales/default.json` (`sales-pipeline-steps.ts`,
// `salesStage`, `SALES_STAGE_TITLE`), здесь их нет.

/* ------------------------------------------------------------------ */

/** Роль с заглавной — для подписей в интерфейсе (рельс, access-denied). */
const ROLE_TITLE: Record<string, string> = {
  admin: "Администратор",
  sales: "Продажи",
  admissions: "Приёмная",
};
export const roleTitle = (v: string | null | undefined) => lookup(ROLE_TITLE, v);

/**
 * Статусы контура договора: шаблон (draft/approved/retired), артефакты
 * (draft/approved/rejected) и пункты постдоговорного чек-листа.
 */
const CONTRACT_STATUS: Record<string, string> = {
  approved: "Утверждён",
  blocked: "Заблокирован",
  delivered: "Выполнен",
  draft: "Черновик",
  in_progress: "В работе",
  open: "Открыт",
  rejected: "Отклонён",
  retired: "Снят",
};
export const contractStatus = (v: string | null | undefined) =>
  lookup(CONTRACT_STATUS, v);

/**
 * Слова журнала действий (безопасный аудит платформы).
 *
 * Ключи — канонические allowlist-ы аудита, и `satisfies` требует полноты:
 * пропущенный ключ — ошибка сборки, а не сырая строка на экране. Если во
 * времени выполнения всё же придёт неизвестное действие, строка не рисуется
 * и попадает в счёт «без названия» внизу списка.
 */
const JOURNAL_EVENT_WORD: Readonly<Record<string, string>> = {
  "lead.manual.create": "Лид добавлен вручную",
  "ai.control.set": "Управление ИИ изменено",
  "ai.draft.generate": "Черновик ответа ИИ создан",
  "ai.draft.language.resolve": "Определён язык черновика ИИ",
  "ai.draft.record": "Черновик ИИ записан",
  "ai.draft.request": "Запрошен черновик ИИ",
  "ai.draft.request.knowledge": "Подобраны знания для черновика ИИ",
  "ai.draft.review": "Черновик ИИ проверен",
  "ai.fact.record": "Факт ИИ записан",
  "ai.memory.record": "Память ИИ записана",
  "ai.proposal.review": "Предложение ИИ проверено",
  "ai.qualification.record": "Квалификация ИИ записана",
  "ai.retrieval.preview": "Предпросмотр поиска ИИ",
  "application.create": "Заявка заведена",
  "application.details.update": "Данные заявки изменены",
  "application.partner.details.update": "Данные партнёра по заявке изменены",
  "application.status.change": "Статус заявки изменён",
  "audit.export": "Журнал выгружен",
  "autonomous.reply.control.set": "Автоответ переключён",
  "case.chat.await": "Отметка ожидания в чате дела изменена",
  "case.chat.post": "Сообщение в чате дела отправлено",
  "case.create": "Дело заведено",
  "case.curator.set": "Куратор дела назначен",
  "case.handoff.acknowledge": "Куратор принял передачу",
  "case.handoff.clarification": "Куратор запросил уточнение",
  "case.coverage.start": "Назначено временное замещение",
  "case.coverage.return": "Дело возвращено основному куратору",
  "case.handoff.create": "Передача дела оформлена",
  "case.lifecycle.change": "Состояние дела изменено",
  "case.pipeline.move": "Дело перемещено на доске поступления",
  "case.route.change": "Маршрут дела изменён",
  "case.sales.owner.sync": "Ответственный по делу в продажах обновлён",
  "case.next.action.change": "Следующий шаг изменён",
  // Смена направления дела (миграция «аудит направления»; 292 пишет действие).
  // Подпись со значениями - `caseDirectionChangeLine` / `journalEventText` ниже.
  "case.direction.set": "Направление дела изменено",
  "lead.admissions.handoff.completed": "Дело передано в сопровождение",
  "case.update.append": "Запись добавлена в дело",
  "catalog.import.batch.create": "Партия импорта каталога создана",
  "catalog.import.batch.review": "Партия импорта каталога проверена",
  "catalog.import.batch.validate": "Партия импорта каталога провалидирована",
  "catalog.import.candidate.stage": "Кандидат каталога подготовлен",
  "communication.conversation.create": "Диалог создан",
  "communication.conversation.link": "Диалог привязан",
  "communication.manual.authorize": "Ручная отправка разрешена",
  "communication.manual.send": "Сообщение отправлено вручную",
  "communication.manual.send.request": "Запрошена ручная отправка",
  "communication.message.record": "Сообщение записано",
  "communication.participant.record": "Участник диалога записан",
  "communication.provider.observe": "Снято состояние провайдера связи",
  "communication.waha.history.begin": "Сверка истории WhatsApp начата",
  "communication.waha.history.complete": "Сверка истории WhatsApp завершена",
  "communication.waha.history.pause": "Сверка истории WhatsApp приостановлена",
  "communication.waha.history.project": "История WhatsApp спроецирована",
  "communication.waha.project": "Сообщение WhatsApp спроецировано",
  "communication.waha.project.retry": "Повтор проекции WhatsApp",
  "contract.draft.generate": "Черновик договора создан",
  "contract.draft.review": "Черновик договора проверен",
  "contract.template.version.approve": "Версия шаблона договора утверждена",
  "contract.template.version.create": "Версия шаблона договора создана",
  "contract.template.version.retire": "Версия шаблона договора отозвана",
  "country.requirement.apply": "Требования страны применены",
  "country.requirement.source.link": "Источник требований страны привязан",
  "country.requirement.version.approve": "Версия требований страны утверждена",
  "country.requirement.version.create": "Версия требований страны создана",
  "country.requirement.version.retire": "Версия требований страны отозвана",
  "decision.backlog.create": "Решение отложено в бэклог",
  "decision.backlog.transition": "Отложенное решение переведено",
  "document.checklist.baseline.seed": "Базовый чеклист документов создан",
  "document.download.grant": "Выдан доступ к скачиванию документа",
  "document.download.sign.authorize": "Скачивание документа подписано",
  "document.media.attach.complete": "Вложение сообщения прикреплено к делу",
  "document.media.attach.reserve": "Прикрепление вложения к делу начато",
  "document.requirement.create": "Требование к документам создано",
  "document.requirement.retire": "Требование к документам снято",
  "document.slot.application.link": "Документ привязан к заявке",
  "document.slot.application.unlink": "Документ отвязан от заявки",
  "document.slot.create": "Пункт документов создан",
  "document.slot.custom.create": "Свой пункт документов создан",
  "document.slot.metadata.change": "Пункт документов изменён",
  "document.slot.remove": "Пункт документов убран",
  "document.slot.visa.link": "Документ привязан к визе",
  "document.slot.visa.unlink": "Документ отвязан от визы",
  "document.upload.finalize": "Документ загружен",
  "document.upload.reserve": "Загрузка документа начата",
  // Пишет проверка на вирусы после загрузки, а не заверение: отдельного заверения человеком нет.
  "document.validation.attest": "Файл загружен и проверен на вирусы",
  "document.version.record": "Версия документа записана",
  "document.version.review": "Версия документа проверена",
  "finance.obligation.create": "Платёжное обязательство создано",
  "finance.payment.record": "Платёж записан",
  "finance.paymentdetails.update": "Реквизиты для оплаты изменены",
  "finance.receipt.accept": "Чек студента принят",
  "finance.receipt.attach": "Студент приложил чек к оплате",
  "finance.receipt.reject": "Чек студента отклонён",
  "finance.receipt.submit": "Студент приложил чек",
  "finance.stop.create": "Финансовый стоп поставлен",
  "finance.stop.resolve": "Финансовый стоп снят",
  "knowledge.chunkset.publish": "Фрагменты базы знаний опубликованы",
  "knowledge.version.publish": "Версия базы знаний опубликована",
  "knowledge.version.retire": "Версия базы знаний отозвана",
  "lead.admissions.gate.contract.confirmed": "Подтверждён договор для передачи",
  "lead.admissions.gate.firstpayment.confirmed": "Подтверждён первый платёж для передачи",
  "lead.admissions.gate.overridden": "Передача разрешена в обход условий",
  "lead.cabinet.prepare": "Портал лида подготовлен",
  "lead.registration.link.create": "Создана ссылка для регистрации",
  "membership.permission.change": "Права сотрудника изменены",
  "membership.provision": "Сотрудник заведён",
  "membership.role.change": "Роль сотрудника изменена",
  "membership.scope.organization.assign": "Сотруднику назначена организация",
  "membership.scope.organization.revoke": "У сотрудника отозвана организация",
  "membership.status.change": "Статус сотрудника изменён",
  "staff.department.create": "Отдел создан",
  "staff.department.update": "Сведения об отделе изменены",
  "staff.department.archive": "Отдел перенесён в архив",
  "staff.department.restore": "Отдел восстановлен",
  "staff.organization.details.change": "Рабочие сведения сотрудника изменены",
  "messaging.integration.health.record": "Состояние мессенджера записано",
  "note.create": "Заметка добавлена",
  "notification.consent.set": "Согласие на уведомления изменено",
  "notification.create": "Уведомление создано",
  "notification.read": "Уведомление прочитано",
  "organization.bootstrap": "Организация создана",
  "pilot.cohort.configured": "Пилотная когорта настроена",
  "pilot.cohort.member.automatic": "Участник включён в пилот автоматически",
  "pilot.cohort.member.excluded": "Участник исключён из пилота",
  "pilot.cohort.member.included": "Участник включён в пилот",
  "post.contract.item.update": "Пункт сопровождения изменён",
  "post.contract.items.seed": "Пункты сопровождения заведены",
  "post.contract.report.generate": "Отчёт сопровождения создан",
  "post.contract.report.review": "Отчёт сопровождения проверен",
  "rbac.bundle.upgrade": "Набор прав обновлён",
  "snippet.archive": "Шаблон ответа перенесён в архив",
  "snippet.create": "Шаблон ответа создан",
  "snippet.update": "Шаблон ответа изменён",
  // С 363 кабинет по делу открывает и куратор, с 374 он же сбрасывает пароль: кто именно, журнал показывает отдельно.
  "student.account.create": "Сотрудник создал портал студента",
  "student.password.reset": "Сотрудник сбросил пароль студента",
  "student.portal.authority.activate": "Открыт Портал",
  "student.profile.upsert": "Анкета студента обновлена",
  "task.change": "Задача изменена",
  "task.create": "Задача создана",
  "visa.create": "Визовое дело создано",
  "visa.status.change": "Статус визы изменён",
  "workflow.contract.create": "Контракт процесса создан",
  "workflow.source.link": "Источник процесса привязан",
  "workflow.source.register": "Источник процесса зарегистрирован",
  "workflow.source.retire": "Источник процесса отозван",
  "workflow.source.review": "Источник процесса проверен",
  "workflow.version.approve": "Версия процесса утверждена",
  "workflow.version.create": "Версия процесса создана",
  "workflow.version.retire": "Версия процесса отозвана",

  // Миграция 255 (предложение, не применена — PLAN_CHANGES.md «2026-09-29 —
  // «Журнал действий»: серверный allowlist аудита расширен на 72 действия
  // (предложение, миграция 255)», итог 71 — подраздел «Правка лида»,
  // PR #1120 head 170efb75): 65 новых действий
  // (case.contract_file.upload из исходных 73 оставлено вне allowlist-а —
  // независимый дефект уже применённой 189, см. 255's header;
  // document.slot.scaninvalidate перенесено в EXCLUDE правкой лида — тот же
  // класс одноразового deploy-бэкфилла, что и уже исключённые
  // lead.sales.stage.normalized/staff.roles.migrated).
  // Ещё 6 действий этого расширения (case.coverage.start,
  // case.coverage.return, case.handoff.acknowledge, case.handoff.clarification,
  // case.next.action.change, lead.manual.create) уже были здесь выше —
  // добавлены заранее как отдельные ключи в union-типе до того, как стали
  // настоящими PlatformAuditAction; теперь это просто ключи объекта, тип ниже
  // не несёт для них отдельного union-члена.
  "application.document.review": "Документ заявки проверен",
  "application.requirements.save": "Требования заявки сохранены",
  "case.handoff.decline": "Куратор отклонил назначение",
  "docs.student.create": "Дело заведено в EVO Docs",
  "case.payment.receipt.upload": "Чек об оплате загружен",
  "case.payment.row.delete": "Строка оплаты удалена",
  "case.payment.row.restore": "Строка оплаты возвращена",
  "case.tranche.save": "Транш сохранён",
  "case.cost.set": "Стоимость договора изменена",
  "case.tranche.close": "Остаток платежа убран",
  "case.tranche.rebalance": "Строка договора пересчитана",
  "lead.lifecycle.change": "Состояние лида изменено",
  "lead.sale.conditions.save": "Условия сделки по лиду сохранены",
  "lead.sales.workflow.changed": "Этап работы с лидом изменён",
  "lead.testflag.change": "Пометка «Тестовый лид» изменена",
  "lead.website.receive": "Лид получен с сайта",
  "sales.register.create": "Запись отчёта продаж создана",
  "sales.register.update": "Запись отчёта продаж изменена",
  "sales.register.archive": "Запись отчёта продаж архивирована",
  "sales.register.restore": "Запись отчёта продаж восстановлена",
  "sales.register.pipeline": "Запись отчёта продаж создана из карточки клиента",
  "sales.register.lead.link": "Лид привязан к записи отчёта продаж",
  "sales.register.lead.unlink": "Лид отвязан от записи отчёта продаж",
  "sales.register.import": "Отчёт продаж перенесён",
  "sales.register.target": "План отчёта продаж изменён",
  "sales.register.manager.label": "Написание менеджера сохранено",
  "staff.role.create": "Роль создана",
  "staff.role.copy": "Роль скопирована",
  "staff.role.save": "Роль сохранена",
  "staff.role.archive": "Роль перенесена в архив",
  "staff.role.restore": "Роль восстановлена",
  "staff.role.publish": "Роль опубликована",
  "staff.role.assignments": "Назначения ролей сотрудника изменены",
  "staff.system.admin": "Доступ администратора изменён",
  "staff.task.create": "Рабочая задача создана",
  "staff.task.edit": "Рабочая задача изменена",
  "staff.task.status": "Статус рабочей задачи изменён",
  "team.chat.post": "Сообщение в командном чате отправлено",
  "team.chat.edit": "Сообщение в командном чате изменено",
  "team.chat.delete": "Сообщение в командном чате удалено",
  "team.chat.moderate": "Сообщение в командном чате удалено модератором",
  "company.file.folder.create": "Папка файлов компании создана",
  "company.file.folder.rename": "Папка файлов компании переименована",
  "company.file.folder.move": "Папка файлов компании перемещена",
  "company.file.folder.archive": "Папка файлов компании перенесена в архив",
  "company.file.file.create": "Файл компании создан",
  "company.file.file.rename": "Файл компании переименован",
  "company.file.file.move": "Файл компании перемещён",
  "company.file.file.archive": "Файл компании перенесён в архив",
  "company.file.upload.reserve": "Загрузка файла компании начата",
  "company.file.upload.finalize": "Файл компании загружен",
  "company.file.download.grant": "Выдан доступ к скачиванию файла компании",
  "student.profile.start": "Анкета студента начата",
  "student.profile.field.review": "Поле анкеты студента проверено",
  "student.profile.export.attempted": "Экспорт анкеты студента запрошен",
  "student.profile.export.generated": "Экспорт анкеты студента сформирован",
  "student.profile.export.failed": "Экспорт анкеты студента не удался",
  "student.profile.recognition.publish": "Предложения распознавания анкеты опубликованы",
  // Экспорт документа — не только анкета студента: те же 9 действий пишут
  // экспорты форм вузов и партнёрских пакетов (тип объекта document_export),
  // поэтому подписи нейтральные («документа», не «документа анкеты»).
  "document.export.prepared": "Экспорт документа подготовлен",
  "document.export.begun": "Экспорт документа начат",
  "document.export.sealed": "Экспорт документа сохранён",
  "document.export.reconciled": "Экспорт документа сверен",
  "document.export.ready": "Экспорт документа готов",
  "document.export.failed": "Экспорт документа не удался",
  "document.export.unknown": "Итог экспорта документа не определён",
  "document.export.download.verified": "Скачивание экспорта документа подтверждено",
  "document.export.download.failed": "Скачивание экспорта документа не подтверждено",
  "prompt.artifact.publish": "Версия инструкции ИИ опубликована",
  "prompt.artifact.retire": "Версия инструкции ИИ отозвана",
  "work.review.resolve": "Разбор фоновой задачи закрыт",
  "media.download.grant": "Выдан доступ к скачиванию вложения",
  // Телефония (миграция 291, срез T2). Подписи нейтральные: в журнале нет ни
  // номера, ни имени клиента, ни ссылки на запись.
  "telephony.recording.listen": "Выдан доступ к прослушиванию записи звонка",
  "telephony.dial": "Запрошен звонок из CRM",
  "telephony.result.set": "Результат звонка проставлен",
  "telephony.settings.change": "Настройки телефонии изменены",
  "telephony.mapping.change": "Сопоставление пользователя телефонии изменено",
  "telephony.automation.stop": "Автоматика телефонии остановлена по потолку",
  // «Подключение WhatsApp» (миграция 311). Подписи без номера, QR и кода: в записи журнала
  // их нет, а вид запроса (QR или код по номеру) различает само действие.
  "whatsapp.connect.qr": "Запрошен QR для подключения WhatsApp",
  "whatsapp.connect.code": "Запрошен код для подключения WhatsApp",
  // «Отчёты Looker Studio» (миграция 323). В записи журнала только ключ отчёта и идентификаторы (не адрес), на экран они
  // не выводятся: подпись говорит, что изменилась ссылка, а не какая.
  "report.link.change": "Ссылка на отчёт Looker Studio изменена",
  // «Кураторы стран» (миграция 335): какой страны и кто — в записи журнала, на экран не выводится.
  "country.curator.change": "Куратор страны изменён",
  // Удаление аккаунта (миграции 280 и 315). Подписи без имени, почты и идентификатора Auth: в записи
  // журнала их нет, а объект — запрос на удаление, не человек.
  "account.deletion.request": "Принят запрос на удаление аккаунта",
  "account.deletion.process": "Записи аккаунта удалены в базе",
  "account.deletion.complete": "Автоматическое удаление аккаунта завершено",
  "account.deletion.manual.complete": "Ручное удаление аккаунта отмечено выполненным",
  "account.deletion.email": "Записан итог письма об удалении аккаунта",
  // Склейка двух карточек одного человека (миграция 316; пишет 308). В записи только
  // идентификаторы, имён и телефонов нет; объект - оставленный клиент.
  "client.duplicate.merge": "Карточки клиента объединены",
  // «ИИ-агенты» на Claude Managed Agents (миграция 317). В записях журнала нет текстов инструкций,
  // сообщений и документов: только идентификаторы, названия инструментов, статусы и числа.
  "ai.agent.config.change": "Настройки ИИ-агента изменены",
  "ai.agent.sync": "ИИ-агент синхронизирован с Claude",
  "ai.agent.token.rotate": "Токен доступа ИИ-агента обновлён",
  "ai.agent.run.start": "Запущен ИИ-агент",
  "ai.agent.run.finish": "ИИ-агент закончил запуск",
  "ai.agent.tool.read": "ИИ-агент прочитал данные клиента",
  "ai.agent.tool.write": "ИИ-агент изменил данные",
  "ai.agent.draft.create": "ИИ-агент подготовил сообщение",
  "ai.agent.draft.decide": "Решение по сообщению ИИ-агента",
  "ai.agent.message.send": "ИИ-агент отправил сообщение",
  "ai.agent.document.read": "ИИ-агент открыл документ студента",
  // «Мозг компании» (миграция 381). В записи только тема, аудитория и коды изменённых полей, без текста факта.
  "ai.fact.change": "Факт компании для ИИ-агентов изменён",
  // Согласие студента на ИИ-помощников (миграция 320). В записи только состояние и версия текста, без имени.
  "ai.consent.grant": "Студент разрешил ИИ-помощников",
  "ai.consent.decline": "Студент не разрешил ИИ-помощников",
  // Принятие Политики конфиденциальности (миграция 356). В записи только версия и источник.
  "privacy.policy.accept": "Студент принял политику конфиденциальности",
  // Видео в шагах пути (миграция 390). В записи только ключ, состояние и вид источника.
  "timeline.video.change": "Видео в пути студента изменено",
  // Теги дела (миграция 397): поставлен или снят тег (у Китая — контрагент).
  "case.tag.change": "Теги дела изменены",
} satisfies Readonly<Record<PlatformAuditAction, string>>;

const JOURNAL_OBJECT_WORD: Readonly<Record<string, string>> = {
  ai_draft: "Черновик ИИ",
  ai_draft_request: "Запрос черновика ИИ",
  ai_draft_request_knowledge_selection: "Подбор знаний для черновика ИИ",
  ai_retrieval_request: "Поисковый запрос ИИ",
  approved_knowledge_chunk_set: "Набор фрагментов базы знаний",
  approved_knowledge_version: "Версия базы знаний",
  audit_export: "Экспорт журнала",
  staff_department: "Отдел",
  staff_organizational_details: "Рабочие сведения сотрудника",
  case_task: "Задача по делу",
  catalog_import_batch: "Партия импорта каталога",
  catalog_import_candidate: "Кандидат импорта каталога",
  client: "Клиент",
  communication_conversation: "Диалог",
  communication_message: "Сообщение",
  contract_template_version: "Версия шаблона договора",
  conversation_ai_control: "Управление ИИ в диалоге",
  conversation_ai_fact: "Факт ИИ по диалогу",
  conversation_ai_memory: "Память ИИ по диалогу",
  conversation_ai_qualification: "Квалификация ИИ по диалогу",
  conversation_participant: "Участник диалога",
  country_requirement_version: "Версия требований страны",
  country_requirement_version_source: "Источник требований страны",
  decision_backlog: "Отложенное решение",
  document_requirement: "Требование к документам",
  document_slot: "Пункт чеклиста документов",
  document_version: "Версия документа",
  durable_work_item: "Фоновая задача",
  gemini_proposal_review: "Проверка предложения ИИ",
  lead: "Лид",
  manual_send_authorization: "Разрешение ручной отправки",
  messaging_integration_health_event: "Состояние мессенджера",
  notification: "Уведомление",
  notification_consent: "Согласие на уведомления",
  organization: "Организация",
  organization_membership: "Членство в организации",
  payment_details: "Реквизиты для оплаты",
  payment_event: "Платёж",
  payment_obligation: "Платёжное обязательство",
  pilot_cohort_configuration: "Настройка пилотной когорты",
  pilot_cohort_membership: "Участие в пилотной когорте",
  post_contract_item: "Пункт сопровождения",
  post_contract_item_set: "Набор пунктов сопровождения",
  post_contract_report: "Отчёт сопровождения",
  provider_reconciliation_event: "Сверка с провайдером",
  reply_snippet: "Шаблон ответа",
  source_registry: "Реестр источников",
  stop_factor: "Финансовый стоп",
  student_case: "Дело студента",
  student_case_contract_draft: "Черновик договора",
  student_case_update: "Запись в деле",
  student_profile: "Анкета студента",
  university_application: "Заявка в вуз",
  visa_case: "Визовое дело",
  waha_history_reconciliation_run: "Сверка истории WhatsApp",
  workflow_contract: "Контракт процесса",
  workflow_contract_version: "Версия контракта процесса",
  workflow_contract_version_source: "Источник контракта процесса",

  // Миграция 255 (предложение, не применена — см. комментарий над
  // JOURNAL_EVENT_WORD выше): 16 новых типов объектов (16-й, document_export,
  // добавлен правкой по ревью PR #1120, head 24b3184b).
  ai_prompt_artifact_version: "Версия инструкции ИИ",
  communication_media: "Вложение переписки",
  company_file: "Файл компании",
  company_file_folder: "Папка файлов компании",
  company_file_version: "Версия файла компании",
  document_export: "Файл экспорта документа",
  membership: "Доступ сотрудника",
  payment_receipt_file: "Чек об оплате",
  sales_manager_label: "Написание менеджера",
  sales_register: "Запись отчёта продаж",
  sales_register_import: "Перенос отчёта продаж",
  sales_register_target: "План отчёта продаж",
  staff_role: "Роль",
  staff_notification: "Уведомление сотрудника",
  staff_task: "Рабочая задача",
  team_chat_message: "Сообщение в командном чате",
  work_review_case: "Разбор фоновой задачи",

  // Телефония (миграция 291, срез T2).
  telephony_call: "Звонок",
  telephony_dial_request: "Запрос на звонок из CRM",
  telephony_settings: "Настройки телефонии",

  // Удаление аккаунта (миграция 315).
  account_deletion_request: "Запрос на удаление аккаунта",

  // «ИИ-агенты» (миграция 317).
  ai_agent: "ИИ-агент",
  ai_agent_run: "Запуск ИИ-агента",
  ai_agent_draft: "Сообщение ИИ-агента",
  ai_company_fact: "Факт компании",

  // Согласие студента на ИИ-помощников (миграция 320).
  student_ai_consent: "Согласие на ИИ-помощников",
  // Принятие Политики конфиденциальности (миграция 356).
  student_payment_receipt: "Чек студента",
  student_privacy_consent: "Принятие политики конфиденциальности",
  // Видео в шагах пути (миграция 390).
  timeline_video: "Видео в пути студента",
} satisfies Readonly<Record<PlatformAuditResourceType, string>>;

/**
 * Категория актора безопасного журнала; персональных данных в нём нет.
 * Студент и сотрудник различаются по стороне членства (миграция 257),
 * «пользователь» — сторона не определена.
 */
const JOURNAL_ACTOR_WORD: Readonly<Record<string, string>> = {
  Staff: "сотрудник",
  Student: "студент",
  User: "пользователь",
  Service: "сервис",
  System: "система",
} satisfies Readonly<Record<PlatformAuditActorDisplayLabel, string>>;

/** Действия вне списка «Журнала действий», но в «Истории» дела: значения имени, телефона и почты не идут, только сам факт. */
const HISTORY_ONLY_EVENT_WORD: Readonly<Record<string, string>> = { "student.contact.update": "Изменены контакты" };

export const journalEvent = (v: string | null | undefined) =>
  lookup(JOURNAL_EVENT_WORD, v) ?? lookup(HISTORY_ONLY_EVENT_WORD, v);

const TASK_CHANGE_FIELD: Readonly<Record<string, string>> = {
  status: "статус", priority: "приоритет", due_at: "срок", due_on: "срок",
  assignee_membership_id: "исполнитель",
};
export const taskChangeField = (v: string) => lookup(TASK_CHANGE_FIELD, v);
export const journalObject = (v: string | null | undefined) =>
  lookup(JOURNAL_OBJECT_WORD, v);
export const journalActor = (v: string | null | undefined) =>
  lookup(JOURNAL_ACTOR_WORD, v);

// --- Смена направления дела в «Журнале действий» и «Истории» дела ----------
// (миграция «аудит направления»). Значения приходят из `before_state` /
// `after_state` записи 292 уже сведёнными сервером до кодов пяти направлений
// сотрудников; здесь они только превращаются в слова.

/**
 * «Направление: Китай → Малайзия»; при первой установке «Направление: Малайзия».
 * `null`, если показывать нечего: поля нет, `to` или `from` вне пяти кодов
 * (IT, CZ и всё неизвестное), значения равны. Сырой код не возвращается никогда.
 */
export function caseDirectionChangeLine(change: unknown): string | null {
  const parsed = parseCaseDirectionChange(change);
  if (parsed === null) return null;
  const to = DIRECTION_LABELS[parsed.to];
  return parsed.from === null
    ? `Направление: ${to}`
    : `Направление: ${DIRECTION_LABELS[parsed.from]} → ${to}`;
}

/**
 * Что случилось с документом — вторая половина строки «Истории» после названия пункта (388):
 * «Загранпаспорт — принят». У проверки версии вместо «проверен» — решение («принят», «нужно исправить»).
 */
const CASE_DOCUMENT_EVENT: Readonly<Record<string, string>> = {
  "document.slot.create": "пункт добавлен",
  "document.slot.custom.create": "пункт добавлен",
  "document.slot.metadata.change": "пункт изменён",
  "document.version.record": "записана новая версия",
  "document.validation.attest": "файл загружен",
  "document.version.review": "проверен",
};

/** «Загранпаспорт — принят», «Удалён пункт „Справка“»; без названия или для другого действия — `null` (остаются слова действия). */
export function caseDocumentEventLine(action: string | null | undefined, detail: CaseDocumentDetail | null | undefined): string | null {
  if (action === "document.slot.remove") return detail?.title ? `Удалён пункт „${detail.title}“` : null;
  if (!action || !detail?.title || !Object.hasOwn(CASE_DOCUMENT_EVENT, action)) return null;
  const verb = action === "document.version.review" ? (documentReviewDecision(detail.decision) ?? CASE_DOCUMENT_EVENT[action]) : CASE_DOCUMENT_EVENT[action];
  return `${detail.title} — ${verb}`;
}

/** Кто сделал (388): имя сотрудника, «Студент» или «Система»; сотрудник без имени и неизвестный автор — `null`. */
export function caseEventAuthorWord(author: CaseEventAuthor | null | undefined): string | null {
  if (!author) return null;
  if (author.kind === "student") return "Студент";
  if (author.kind === "system") return "Система";
  return author.name;
}

/**
 * Подпись события для «Журнала», «Истории» дела, ленты и досье: слова действия
 * (`journalEvent`), для смены направления - строка со значениями, если они
 * известны, для записанного платежа - сумма и название (376), если они пришли,
 * для события документа - название пункта и что с ним случилось (388).
 * Неизвестное действие - `null`, как у `journalEvent`.
 */
export function journalEventText(
  action: string | null | undefined,
  directionChange?: unknown,
  paymentDetail?: CasePaymentDetail | null,
  documentDetail?: CaseDocumentDetail | null,
): string | null {
  const base = journalEvent(action);
  if (base === null) return null;
  if (action && paymentDetail && isCasePaymentAction(action)) return casePaymentLine(paymentDetail, action);
  const documentLine = caseDocumentEventLine(action, documentDetail);
  if (documentLine) return documentLine;
  return action === "case.direction.set"
    ? (caseDirectionChangeLine(directionChange) ?? base)
    : base;
}
/** Separate curator response, never the completed Sales handoff lifecycle. */
export function handoffAcknowledgementLabel(value: string): string | null {
  const labels: Record<string, string> = {
    accepted: "Дело принято куратором",
    clarification_requested: "Нужно уточнение от продаж",
    declined: "Назначение отклонено куратором",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

export function staffScopeLabel(value: string): string | null {
  return lookup({ own: "Свои записи", organization: "Вся организация", department: "Отдел", direction: "Направление", record: "Отдельная запись" }, value);
}

export function staffAuthConflictMessage(value: string | null | undefined): string | null {
  if (!value) return null;
  const messages: Record<string, string> = {
    legacy_access_review_required: "Приглашение создано до обновления ролей. Проверьте и сохраните согласованные права в этом запросе.",
    prepared_access_invalid: "Подготовленные права больше не подходят. Выберите действующие роли и области доступа.",
    role_version_changed: "Роль изменилась после подготовки приглашения. Проверьте её текущие действия и заново подтвердите права.",
    scope_changed: "Область доступа изменилась. Проверьте выбранный отдел или направление.",
    identity_already_linked: "Этот аккаунт уже связан с профилем. Сначала проверьте его принадлежность; смена ролей в приглашении этот конфликт не устранит.",
    recovery_target_unavailable: "Аккаунт сотрудника изменился или недоступен. Проверьте его карточку перед новым запросом восстановления.",
  };
  return Object.hasOwn(messages, value) ? messages[value] : "Настройки запроса требуют проверки администратора.";
}

export function staffAccessSummary(member: Readonly<{ systemRole: "admin" | "staff"; assignments: readonly Readonly<{ label: string }>[] }>): string {
  return member.systemRole === "admin" ? "Администратор" : [...new Set(member.assignments.map((assignment) => assignment.label))].join(", ") || "Роли не назначены";
}

export function staffDirectoryAccessSummary(
  member: Readonly<{ membershipId: string; version: number }>,
  access: Readonly<{ membershipId: string; accessVersion: number; systemRole: "admin" | "staff";
    assignments: readonly Readonly<{ label: string }>[] }> | undefined,
): string {
  if (!access || member.membershipId !== access.membershipId || member.version !== access.accessVersion) {
    return "Права изменились или недоступны. Обновите страницу.";
  }
  return staffAccessSummary(access);
}
export const documentRecognitionCopy = {
  caseTitle: "История распознавания по делу", caseEmpty: "В этом деле заданий пока нет.",
  caseDetail: "Задания по всем версиям, включая заменённые файлы. Новый запуск — «⋯» → «Распознавание» в строке документа.",
  title: "Распознавание полей", loading: "Загружаем историю…", empty: "Для этой версии заданий пока нет.",
  extract: "Распознать поля", retry: "Выбрать для нового запуска", send: "Подтвердить запуск", sending: "Сохраняем запрос…",
  charge: "Разрешаю обработать эту версию документа. Запуск может оплачиваться отдельно; поля проверю вручную.",
  retryCharge: "Это отдельная новая операция над той же версией с текущими моделью, настройками и бюджетом. Она может оплачиваться повторно.",
  accepted: "Запрос сохранён. Результат появится в истории; подтверждение полей остаётся за вами.",
  uncertain: "Ответ на запрос не получен. Он мог сохраниться; не создавайте новый запуск. Проверьте тот же запрос ниже.",
  replay: "Проверить исходный запрос", replayDetail: "Повторяем тот же ID и исходные данные, без нового запуска.",
  older: "Загрузить более ранние", latest: "К последним заданиям",
  review: "Проверить предложения в анкете", proposals: "Предложений", cleanup: "Файл у провайдера",
  unavailable: "История недоступна, чтение повторится само. Новый запуск автоматически не выполняется.",
  profileMissing: "Сначала начните анкету. Документ не создаёт её автоматически.",
  readOnly: "Запуск недоступен с текущими правами или состоянием дела.",
  cancel: "Отменить выбор",
} as const;

export function documentRecognitionState(value: string): string | null {
  const labels: Record<string, string> = {
    queued: "В очереди", preflight: "Проверка документа", uploading: "Передача документа",
    file_processing: "Подготовка у провайдера", generating: "Распознавание полей", result_saved: "Результат сохранён",
    review_ready: "Предложения ждут проверки", failed: "Задание не выполнено", upload_unknown: "Исход передачи неизвестен",
    generation_unknown: "Исход распознавания неизвестен", publication_blocked: "Публикация предложений остановлена", cancelled: "Отменено",
  };
  return labels[value] ?? null;
}
export function documentRecognitionCleanup(value: string): string | null {
  const labels: Record<string, string> = {
    not_uploaded: "Передача не начиналась", pending: "Удаление ещё не подтверждено", deleting: "Проверяется удаление",
    confirmed_absent: "Отсутствие подтверждено", unknown: "Отсутствие не подтверждено — нужна проверка",
  };
  return labels[value] ?? null;
}
export function documentRecognitionError(value: string): string | null {
  const labels: Record<string, string> = {
    invalid_request: "Запрос некорректен. Обновите страницу.", unavailable: "Нет доступа или ответ недоступен.",
    profile_changed: "Анкета изменилась. Обновите страницу перед новым запуском.",
    request_conflict: "Исходный запрос не совпадает с сохранённым. Новый запуск не выполнен.",
    equivalent_job_active: "Для этой версии уже есть задание. Проверьте историю.",
    document_not_eligible: "Документ не подходит для распознавания.", profile_not_started: "Сначала начните анкету.",
    budget_exhausted: "Бюджет обработки исчерпан.", provider_not_configured: "Обработка документов ещё не настроена.",
    ai_consent_missing: "Студент не дал согласия на ИИ-помощников — документ не передаётся на распознавание.",
    access_revoked: "Доступ изменился.", source_changed: "Исходная версия изменилась.", source_unavailable: "Исходный файл недоступен.",
    provider_rejected: "Провайдер отклонил обработку.", provider_unavailable: "Провайдер недоступен.",
    invalid_result: "Результат не прошёл проверку.", upload_unknown: "Исход передачи неизвестен.",
    generation_unknown: "Исход распознавания неизвестен.", publication_blocked: "Предложения не опубликованы.", cancelled: "Задание отменено.",
  };
  return labels[value] ?? null;
}
export const universityFormWorkspace = {
  title: "Бланки университета",
  back: "Вернуться к университету",
  add: "Добавить бланк",
  createTitle: "Новый бланк",
  name: "Название бланка",
  nameExample: "Например, заявление на поступление",
  createExplanation: "Сначала назовите бланк. На следующем шаге загрузите файл университета.",
  create: "Создать бланк",
  upload: "Загрузить файл",
  creating: "Создаём бланк…",
  cancel: "Отмена",
  saved: "Изменения сохранены.",
  createReason: "Добавление бланка университета",
  checkSaved: "Проверить список бланков",
  checkingExplanation: "Ответ сервера не получен. Бланк мог сохраниться — сначала проверьте список или повторите тот же запрос.",
  retry: "Повторить тот же запрос",
  empty: "Бланков пока нет",
  emptyExplanation: "Добавьте файл университета, чтобы настроить заполнение из анкеты студента.",
  choose: "Выберите бланк",
  chooseExplanation: "Откройте сохранённый бланк или добавьте новый.",
  draft: "Черновик",
  published: "Доступен для заполнения",
  archived: "В архиве",
  sourceChanged: "Сведения об университете изменились. Нужна новая версия бланка.",
  more: "Следующие бланки",
  first: "В начало списка",
  versions: "Версии файла",
  olderVersions: "Предыдущие версии",
  currentVersion: "Последняя версия",
  version: "Версия",
  newVersion: "Загрузить новую версию",
  file: "Файл университета",
  fileHint: "PDF или DOCX, не более 20 МБ.",
  selectedFile: "Выбран файл:",
  source: "Откуда получен бланк",
  sourceHint: "Ссылка на сайт университета или описание письма партнёра.",
  sourceDate: "Дата получения",
  sourceReason: "Добавление версии университетского бланка",
  uploading: "Загружаем и проверяем файл…",
  reserving: "Сохраняем сведения о версии…",
  inspectPending: "Ожидает загрузки или проверки",
  verified: "Файл проверен",
  openSource: "Открыть исходный файл",
  pendingExplanation: "Статус обновится автоматически. Можно вернуться к бланку позже.",
  unknownExplanation: "Не удалось подтвердить результат. Проверьте статус перед следующим действием.",
  fileInvalid: "Выберите PDF или DOCX размером до 20 МБ.",
  fileMismatch: "Это другой файл. Выберите исходный файл этой версии или создайте новую версию.",
  statusUnavailable: "Статус сейчас недоступен. Файл повторно не отправляется.",
  refreshStatus: "Проверить статус",
  reconcile: "Проверить завершение загрузки",
  cancelUpload: "Отменить загрузку",
  cancelConfirm: "Подтверждаю отмену загрузки этой версии",
  reconcileReason: "Проверка завершения загрузки университетского бланка",
  cancelReason: "Отмена загрузки университетского бланка",
  checking: "Проверяем…",
  reload: "Обновить страницу",
  readUnavailable: "Бланки сейчас недоступны. Попробуйте обновить страницу.",
} as const;

export function universityTemplateUploadState(value: string): string | null {
  const labels: Record<string, string> = {
    prepared: "Загрузка подготовлена", processing: "Проверяем файл", sealed: "Завершаем сохранение",
    verified: "Файл проверен", unknown: "Результат загрузки требует проверки",
    failed: "Загрузка не завершена", cancelled: "Загрузка отменена",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

export const universityPdfMapping = {
  explanation: "Выделите место в бланке и выберите данные анкеты. Подписи, фото и согласия оставьте для заполнения вручную.",
  page: "Страница", pageView: "Исходный PDF с полями", zoom: "Масштаб", fit: "По ширине", field: "Поле",
  draw: "Выделить область", cancelDraw: "Отменить выделение", add: "Добавить поле без мыши",
  drawHint: "Проведите от одного угла поля до другого. На телефоне можно добавить поле кнопкой и настроить его положение.",
  empty: "Добавьте первое поле на странице бланка.", precision: "Точное положение и размер",
  precisionHint: "Координаты считаются от верхнего левого угла страницы, в пунктах PDF. Поле можно перетащить, нижний правый угол — потянуть для изменения размера. Стрелки сдвигают выбранное поле; Shift увеличивает шаг.",
  resize: "Изменить размер поля",
  x: "Слева", y: "Сверху", width: "Ширина", height: "Высота", cellLabel: "Количество клеток для букв", noCells: "Без клеток",
  remove: "Удалить поле", undo: "Отменить последнее изменение", reset: "Вернуть сохранённую настройку",
  bounds: "Поле должно помещаться на странице. Минимальный размер — 12 × 12 пунктов.",
  overlap: "Поля пересекаются. Сдвиньте одно из них или измените размер.",
  cells: "Проверьте число клеток: от 1 до 120, ширина каждой — не менее 5 пунктов.",
  noSpace: "Свободного места для стандартного поля нет. Выделите область нужного размера на странице.",
} as const;

export const universityFormManagement = {
  mappings: "Настройка заполнения",
  mappingVersion: "Настройка",
  mappingCount: "Полей для заполнения:",
  mappingEmpty: "Выберите поля анкеты для заполнения бланка.",
  mappingPending: "Ожидает проверки",
  mappingApproved: "Проверена",
  mappingRejected: "Нужны исправления",
  review: "Проверить настройку",
  reviewExplanation: "Сверьте выбранные поля с исходным бланком. Проверка относится только к этой сохранённой настройке.",
  approve: "Подтвердить настройку",
  reject: "Вернуть на исправление",
  decision: "Результат проверки",
  reviewConfirm: "Я сверил поля с исходным бланком",
  reviewReason: "Проверка настройки университетского бланка",
  reviewSaved: "Результат проверки сохранён.",
  publish: "Разрешить заполнение",
  publishExplanation: "Эта проверенная настройка станет доступна сотрудникам. Предыдущая версия сохранится в истории.",
  publishConfirm: "Использовать эту настройку для заполнения бланка",
  publishReason: "Публикация проверенной настройки университетского бланка",
  publishSaved: "Бланк доступен для заполнения.",
  archive: "Убрать бланк в архив",
  archiveExplanation: "Бланк перестанет предлагаться для нового заполнения. Файлы и история сохранятся.",
  archiveConfirm: "Убрать бланк из доступных для заполнения",
  archiveReason: "Архивирование университетского бланка",
  archiveSaved: "Бланк перемещён в архив.",
  comment: "Комментарий",
  saving: "Сохраняем…",
  next: "Открыть обновлённый бланк",
  history: "История настроек",
  latestMapping: "Последняя настройка",
  savedMapping: "Сохранённые поля и исходный бланк",
  older: "Предыдущие настройки",
  manual: "Вручную",
  optional: "Необязательное поле",
  required: "Обязательное поле",
  edit: "Настроить поля",
  editExplanation: "Выберите, какие данные анкеты подставлять в каждый фрагмент бланка. Подписи и согласия заполняются вручную.",
  sourceExcerpt: "Фрагменты исходного бланка",
  excerptExplanation: "Здесь показан текст для настройки полей, а не внешний вид готового документа.",
  sourceField: "Данные из анкеты",
  skip: "Не заполнять автоматически",
  combined: "Составные поля",
  context: "Контекст в бланке",
  excerptShortened: "Фрагмент сокращён; полный текст — в исходном файле.",
  blank: "Пустое место для заполнения",
  format: "Формат даты",
  dateFull: "Дата полностью",
  day: "День",
  month: "Месяц",
  year: "Год",
  previous: "Предыдущие фрагменты",
  following: "Следующие фрагменты",
  fragment: "Фрагмент",
  of: "из",
  previewLoading: "Открываем фрагменты…",
  previewUnavailable: "Не удалось открыть фрагменты. Настройка остаётся на экране; попробуйте ещё раз.",
  retryPreview: "Повторить открытие",
  saveMapping: "Сохранить настройку",
  mappingReason: "Настройка полей университетского бланка",
  mappingSaved: "Настройка сохранена. Следующий шаг — сверка полей с бланком.",
} as const;

export function universityFormSourceLabel(value: string): string | null {
  const combined: Record<string, string> = {
    full_name: "Имя и фамилия", surname_first_name: "Фамилия и имя",
    father_full_name: "Имя и фамилия отца", mother_full_name: "Имя и фамилия матери",
  };
  return Object.hasOwn(combined, value) ? combined[value] : PROFILE_FIELDS.find(field => field.key === value)?.label ?? null;
}

export function universityTemplateUploadFailure(value: string): string | null {
  const labels: Record<string, string> = {
    source_mismatch: "Файл не совпадает с выбранной версией.", malware_detected: "Файл отклонён проверкой безопасности.",
    scanner_unavailable: "Проверка безопасности временно недоступна.", template_not_eligible: "Этот файл нельзя использовать как бланк.",
    template_runtime_unavailable: "Проверка бланков временно недоступна.", storage_unavailable: "Хранилище временно недоступно.",
    storage_missing: "Сохранённый файл не найден.", access_changed: "Права доступа изменились.",
    source_changed: universityFormWorkspace.sourceChanged, archived: "Бланк перемещён в архив.",
    stale_revision: "Бланк изменился. Обновите страницу.", expired: "Время обработки истекло.",
    cancelled: "Загрузка отменена.", integrity_failed: "Проверка целостности файла не пройдена.",
  };
  return Object.hasOwn(labels, value) ? labels[value] : null;
}

export const partnerPacketExport = {
  title: "Пакеты документов партнёру",
  hint: "Состав фиксируется с версиями оригиналов и сохранённых форм. Подготовка и скачивание не означают отправку партнёру или подачу в университет.",
  cap: "ZIP до 50 МБ и 50 файлов; размер проверим перед сохранением.",
  /** Подпись рядом с «?», за которым `cap`. */
  zipLimit: "Размер ZIP",
  unavailable: "Не удалось загрузить пакеты. Обновите дело; файлы не изменены.",
  inactive: "Новые пакеты готовятся только в активном деле. История доступна ниже.",
  prerequisites: "Нужны заявление и хотя бы один принятый оригинал или сохранённая форма. Добавьте их в существующих разделах дела.",
  application: "Заявление", chooseApplication: "Выберите заявление",
  originals: "Принятые оригиналы", generated: "Сохранённые анкеты и бланки", noGenerated: "Для этого заявления сохранённых форм пока нет.",
  profile: "Анкета студента", form: "Бланк университета", draft: "Черновик", final: "Финальный",
  selected: "Выбрано", of50: "из 50", kb: "КБ", mb: "МБ", lessThanKb: "меньше 1 КБ", version: "версия",
  wrongApplication: "Форма относится к другому заявлению. Снимите выбор или вернитесь к его заявлению.",
  missing: "Выбранный файл больше недоступен в текущем списке. Обновите данные или явно снимите этот выбор.",
  removeMissing: "Снять выбор недоступных файлов", tooMany: "В одном пакете допускается не более 50 файлов.",
  tooLarge: "Выбранные файлы превышают 50 МБ. Уменьшите состав: файлы не будут пропущены автоматически.",
  emptySelection: "Выберите хотя бы один файл.",
  prepare: "Зафиксировать пакет", preparing: "Фиксируем состав…", retryPrepare: "Проверить сохранение", another: "Подготовить ещё один пакет",
  recent: "Последние 20 пакетов", noPackets: "Пакеты ещё не подготовлены.", preparedBy: "Подготовил",
  manifest: "Скачать состав пакета", originalDownload: "Скачать эту версию",
  privacy: "Каждая загрузка повторно проверяет доступ и безопасность файла. Открытая ссылка не создаётся.",
  legacy: "Чтобы сохранить ZIP, подготовьте новый состав.",
  draftInFinal: "В составе есть черновик формы. Для финального ZIP выберите финальную версию и подготовьте новый пакет.",
  createDraft: "Сохранить черновик ZIP", createFinal: "Сохранить финальный ZIP", retryCreate: "Проверить исходную попытку ZIP",
  history: "Сохранённые ZIP", emptyHistory: "Сохранённых ZIP пока нет.", retryRead: "Повторить чтение", refresh: "Обновить данные",
  loading: "Загружаем историю ZIP…", historyFailed: "История ZIP недоступна. Обновите её перед новым сохранением.",
  pending: "Есть незавершённое сохранение ZIP. Сначала проверьте его состояние в истории.",
  package: "Пакет документов", items: "Файлов", historical: "Исторический состав", current: "Зафиксированный состав",
  errors: {
    package_not_ready: "Пакет пока нельзя сохранить. Обновите данные и проверьте состав.",
    package_too_large: "ZIP превышает 50 МБ. Уменьшите состав и подготовьте новый пакет.",
    package_storage_not_ready: "Сохранение ZIP временно недоступно. Попробуйте позже; новый файл не создан.",
    source_changed: "Состав или доступ к файлам изменился. Обновите данные и подготовьте новый пакет.",
    export_failed: "ZIP не сохранён. Проверьте состав, суммарный размер и доступность всех файлов.",
    invalid_request: "Проверьте выбранный пакет и режим ZIP, затем обновите данные.",
    form_not_ready: "Для финального ZIP нужны финальные сохранённые формы. Подготовьте новый состав.",
  } as Readonly<Record<string, string>>,
} as const;

export function universityFormActionMessage(value: string): string | null {
  const messages: Record<string, string> = {
    forbidden: "У вас нет доступа к изменению бланков этого университета.",
    invalid_request: "Проверьте название и заполнение формы.",
    stale_revision: "Бланк уже изменён. Обновите страницу перед следующим действием.",
    request_conflict: "Этот запрос уже использован для другого изменения. Проверьте сохранённый бланк.",
    source_changed: "Сведения об университете изменились. Сначала проверьте актуальную версию.",
    archived: "Бланк в архиве. Его история сохранена, но новые изменения недоступны.",
    not_inspected: "Проверка файла ещё не завершена. Дождитесь результата.",
    not_ready: "Бланк пока не готов к этому действию. Проверьте файл и настройку полей.",
    unavailable: universityFormWorkspace.checkingExplanation,
  };
  return Object.hasOwn(messages, value) ? messages[value] : null;
}

export const applicationUniversitySelector = {
  manual: "Ввести вручную",
  institution: "Университет",
  manualHint: "Без связи с каталогом бланки университета недоступны.",
  searchLabel: "Поиск университета",
  search: "Найти",
  selectLabel: "Университет из каталога",
  placeholder: "Выберите университет",
  loading: "Ищем университеты…",
  hint: "Найдите университет и выберите его из каталога.",
  empty: "Университеты не найдены. Попробуйте другое название.",
  retry: "Повторить поиск",
  previous: "Назад",
  next: "Далее",
  errors: {
    invalid: "Проверьте поисковый запрос: не более 100 символов.",
    forbidden: "Каталог недоступен с текущими правами.",
    unavailable: "Не удалось загрузить каталог. Повторите поиск.",
  },
} as const;

export const settingsStatusWords = {
  database: {
    ready: "доступна",
    failed: "ошибка подключения",
    unavailable: "состояние недоступно",
    missing: "нет данных",
    unverified: "не проверена",
    stale: "проверка устарела",
  },
  /** Проверка не запускалась: это не ошибка и не «Требует внимания». */
  notChecked: "не проверялось",
  /** Провайдер не настраивали: не тревога, а факт. */
  unused: "не используется",
  /** WhatsApp без данных о подключении к CRM. */
  notConnected: "не подключён",
  amoBlocked: {
    feature_disabled: "Синхронизация отключена.",
    configuration_missing: "Подключение не настроено.",
    configuration_invalid: "Параметры подключения некорректны.",
    routing_configuration_invalid: "Правила передачи данных настроены некорректно.",
    token_unavailable: "Доступ к аккаунту amoCRM не подтверждён.",
  },
} as const;

/**
 * S1's «кабинет до продажи»: a portal-activated `state='pending'` case with
 * no curator and no sale yet (plan §10, unified workflow S5). The overview
 * must not name a non-existent curator or fabricate a stage for it.
 */
export const portalPendingCabinet = {
  heading: "Сопровождение",
  managerNotice: "Менеджер свяжется с вами.",
  applicationHeading: "Ваша анкета",
  applicationHint: "Анкета, которую вы отправили и одобрила команда EVO.",
  applicationLink: "Открыть анкету",
} as const;

/**
 * Строка «Документы» в «Сведениях» дела, которое ещё ждёт куратора (`pending`):
 * рабочее место документов определено только для дела в работе (113, `active`
 * и `closed`). Причина — состояние дела, а не права сотрудника, поэтому не
 * «нет доступа».
 */
export const caseDocumentsWords = {
  awaitCurator: "появятся, когда у дела будет куратор",
} as const;

/**
 * Экраны-тупики оболочки: страница не найдена и неперехваченная ошибка
 * рендера. Один словарь на V3 и Student Portal — сообщение остаётся
 * человеческим и одинаковым в обоих мирах.
 */
export const chromeWords = {
  /** Страница отказа в доступе (staff): один заголовок и одна кнопка в свой раздел. */
  accessDenied: {
    staffAction: "В мой раздел",
  },
  notFound: {
    /** Кабинет студента держит надпись над заголовком; у staff CRM её нет — заголовок один (`staffTitle`). */
    eyebrow: "Страница не найдена",
    title: "Такой страницы здесь нет",
    staffTitle: "Страница не найдена",
    staffText: "Ссылка устарела или адрес неверный.",
    studentText: "Ссылка устарела или адрес введён неверно. Вернитесь на портал и откройте нужный раздел заново.",
    staffAction: "В мой раздел",
    studentAction: "Перейти в «Поступление»",
  },
  error: {
    staffTitle: "Не удалось открыть экран",
    staffText: "Попробуйте ещё раз — введённое не потеряно. Если повторится, сообщите руководителю.",
    studentText: "Попробуйте ещё раз или откройте другой раздел через меню. Если ошибка повторится, сообщите куратору.",
    retry: "Попробовать снова",
    staleTitle: "Вышла новая версия",
    staleText: "Эта вкладка открыта на прошлой версии CRM. После обновления экран откроется заново.",
    staleAction: "Обновить страницу",
    staffAction: "В мой раздел",
    studentAction: "На портал",
  },
} as const;

export function settingsBlockedWahaDetail(status: string | undefined): string {
  switch (status) {
    case "WORKING": return "Актуальность проверки подключения не подтверждена.";
    case "SCAN_QR_CODE": return "Требуется подключение WhatsApp по QR-коду.";
    case "STARTING": return "Подключение запускается.";
    case "STOPPED": return "Подключение остановлено.";
    case "FAILED": return "Ошибка подключения.";
    case "UNREACHABLE": return "Сервис WhatsApp не отвечает.";
    default: return "Состояние подключения не подтверждено.";
  }
}

/**
 * Итог сохранения «Следующего шага» (migration 241). Для неизвестного исхода
 * форма повторяет тот же запрос: сервер вернёт уже записанный результат, а не
 * сохранит шаг второй раз.
 */
export function caseNextActionOutcome(value: string, cleared = false): string | null {
  const labels: Record<string, string> = {
    saved: cleared ? "Следующий шаг снят." : "Следующий шаг сохранён.",
    invalid: "Проверьте шаг и срок: шаг — одна строка до 1000 символов, срок без шага не указывается.",
    forbidden: "Нет права менять следующий шаг этого дела.",
    preview: "В просмотре интерфейса роли изменения не сохраняются.",
    // Версия дела (admissions_version) растёт с каждой записью шага и, у дел с
    // playbook, со сменой основной заявки (137) — поэтому три причины, не одна.
    stale: "Шаг уже изменили: другой сотрудник, другая вкладка или правка дела. Обновите.",
    not_active: "Дело не в работе: следующий шаг задаётся только делу в работе.",
    request_conflict: "Этот запрос уже использован с другими данными. Сохраните ещё раз.",
    unavailable: "Не удалось подтвердить сохранение. Повторите: повтор не сохранит шаг дважды.",
  };
  return labels[value] ?? null;
}

/**
 * «Задать направление» / «Сменить» в «Сведениях» дела (миграция 292). Подписи
 * действия и поля; сами названия направлений - `DIRECTION_LABELS`
 * (`admissions-view.ts`), одни на очередь, доску и дело. Направление сотрудников
 * - пять значений, а не шесть стран выбора студента: Италия и Чехия входят в
 * «Европу», поэтому у неё в списке пояснение.
 */
export const caseDirectionWords = {
  field: "Направление",
  set: "Задать направление",
  change: "Сменить",
  /** Хвост имени кнопки «Сменить» для чтения с экрана: без него не ясно, что именно меняется. */
  changeObject: " направление",
  save: "Сохранить",
  saving: "Сохраняем…",
  cancel: "Отмена",
  refresh: "Обновить",
  choose: "Выберите направление",
} as const;
/** Пояснение направления в выборе («Италия, Чехия, Польша, Австрия и Германия») — из `study-countries.json`. */
export const caseDirectionOptionNote = (direction: string): string | null => staffDirectionNote(direction);
export function caseDirectionOutcome(value: string): string | null {
  const labels: Record<string, string> = {
    saved: "Направление сохранено.",
    unchanged: "Это направление уже указано.",
    invalid: "Выберите направление из списка.",
    forbidden: "Нет права менять направление этого дела.",
    preview: "В просмотре интерфейса роли изменения не сохраняются.",
    stale: "Дело уже изменили: другой сотрудник или другая вкладка. Обновите страницу.",
    playbook_bound: "Направление этого дела задано регламентом, его не меняют.",
    closed: "Дело закрыто: направление не меняется.",
    access_lost: "После этой смены вы потеряли бы доступ к делу, поэтому направление не изменено.",
    request_conflict: "Этот запрос уже использован с другими данными. Сохраните ещё раз.",
    unavailable: "Не удалось подтвердить сохранение. Повторите: повтор не запишет направление дважды.",
  };
  return labels[value] ?? null;
}

/**
 * «Закрыть лид» и «Завершить дело» (миграция 246). Ключи причин и исходов —
 * контракт SQL (`platform-closure-contract.ts`); здесь только слова для них и
 * для окна, строки закрытого и ответов сервера.
 */
const LEAD_CLOSE_REASON: Record<string, string> = {
  no_response: "Не отвечает",
  other_agency: "Выбрал другое агентство",
  budget: "Не подходит по бюджету",
  duplicate: "Дубликат",
  other: "Другое",
};
const CASE_CLOSE_OUTCOME: Record<string, string> = {
  enrolled: "Поступил",
  declined: "Отказался",
  not_admitted: "Не прошёл",
  other: "Другое",
};
export const leadCloseReason = (v: string | null | undefined) => lookup(LEAD_CLOSE_REASON, v);
export const caseCloseOutcome = (v: string | null | undefined) => lookup(CASE_CLOSE_OUTCOME, v);

export const closureWords = {
  more: "Ещё действия",
  cancel: "Отмена",
  dismiss: "Скрыть строку",
  reopen: "Вернуть в работу",
  reopening: "Возвращаем…",
  noteLabel: "Что случилось",
  lead: {
    action: "Закрыть лид",
    pending: "Закрываем…",
    legend: "Причина",
    closed: "Закрыт",
    handedOff: "Лид передан в поступление — это продажа. Закрыть его как потерянный нельзя.",
    closedList: "Закрытые",
    closedListTitle: "Закрытые лиды",
    backToBoard: "К воронке продаж",
    backToClosed: "К закрытым лидам",
    /** Lead 360 закрытого лида: почему нет контактов и истории. */
    detailsAfterReopen: "Контакты и история вернутся после «Вернуть в работу».",
    detailsOpenOnly: "Контакты и история видны только у лида в работе.",
    empty: "Закрытых лидов нет.",
    unavailable: "Не удалось загрузить закрытые лиды.",
    noDate: "дата не записана",
  },
  case: {
    action: "Завершить дело",
    pending: "Завершаем…",
    legend: "Исход",
    closed: "Закрыто",
  },
} as const;

/**
 * Окно «Завершить дело»: открытые задачи дела закрытие не отменяет — они
 * остаются в «Задачах» и в их сроках. Число — только прочитанное; не
 * прочитано — то же правило без числа; задач нет — нечего говорить.
 * Предлог «в» не остаётся в конце строки (неразрывный пробел).
 */
export function caseCloseOpenTasks(count: number | null | undefined): string | null {
  if (count === 0) return null;
  return typeof count === "number" && Number.isInteger(count) && count > 0
    ? `Открытые задачи дела (${count}) останутся в\u00a0«Задачах».`
    : "Открытые задачи дела останутся в\u00a0«Задачах».";
}

/**
 * Ответ сервера на закрытие и возврат. Для неизвестного исхода окно
 * повторяет тот же запрос: сервер вернёт уже записанный результат.
 */
export function closureOutcome(
  value: string,
  kind: "lead" | "case",
  closed: boolean,
): string | null {
  const lead = kind === "lead";
  const labels: Record<string, string> = {
    saved: lead ? (closed ? "Лид закрыт." : "Лид снова в работе.") : (closed ? "Дело завершено." : "Дело снова в работе."),
    invalid: lead
      ? "Выберите причину. Для «Другое» напишите, что случилось: одна строка до 500 символов."
      : "Выберите исход. Для «Другое» напишите, что случилось: одна строка до 500 символов.",
    forbidden: lead ? "Нет права закрывать этот лид или возвращать его в работу." : "Нет права завершать это дело или возвращать его в работу.",
    preview: "В просмотре интерфейса роли изменения не сохраняются.",
    stale: lead
      ? "Лид уже изменили: другой сотрудник или другая вкладка. Обновите страницу."
      : "Дело уже изменили: другой сотрудник или другая вкладка. Обновите страницу.",
    handed_off: "Лид передан в поступление — это продажа. Закрыть его как потерянный нельзя.",
    request_conflict: "Этот запрос уже использован с другими данными. Повторите.",
    unavailable: "Не удалось подтвердить. Повторите: повтор не выполнит действие дважды.",
  };
  return labels[value] ?? null;
}

/**
 * «Тестовый лид» (миграция 385, PLAN_CHANGES 28.11): пометка на карточке лида. Тестовый лид не будит ИИ-агентов и не
 * считается в воронке и отчётах агентов; в списках и на доске он остаётся с меткой «Тест».
 */
export const leadTestWords = {
  /** Название переключателя и группы в «Данных лида». */
  label: "Тестовый лид",
  /** Метка в списках, на доске и в карточке лида. */
  badge: "Тест",
  badgeTitle: "Тестовый лид: ИИ-агентов не будит, в воронке не считается",
  hint: "ИИ-агенты не просыпаются от такого лида и не видят его; в воронке продаж он не считается. Данные лида остаются.",
  summaryOn: "Да",
  summaryOff: "Нет",
  pending: "Сохраняем…",
  /** Переключатель закрыт: нет права. */
  readOnly: "Пометку «Тестовый лид» меняет сотрудник с правом вести продажи по этому лиду.",
} as const;

export function leadTestOutcome(value: string, isTest: boolean | null): string | null {
  const labels: Record<string, string> = {
    saved: isTest ? "Лид помечен как тестовый." : "Пометка «Тестовый лид» снята.",
    unchanged: isTest ? "Лид уже помечен как тестовый." : "Лид и так не тестовый.",
    forbidden: "Нет права менять пометку «Тестовый лид» у этого лида.",
    preview: "В просмотре интерфейса роли изменения не сохраняются.",
    archived: "Архивный лид менять нельзя.",
    invalid: "Не удалось прочитать запрос. Обновите страницу.",
    request_conflict: "Этот запрос уже использован с другими данными. Повторите.",
    unavailable: "Не удалось подтвердить. Повторите: повтор не выполнит действие дважды.",
  };
  return labels[value] ?? null;
}

/** Вместо «Карточки лида» и «Заметки» у чата, лид которого сотруднику не открыт (№17, №22). */
export const inboxLeadCardWords = {
  other_owner: "Лид у другого менеджера",
  unowned: "Возьмите лида в воронке",
} as const;

/** «Стоимость договора» в окне «Данные студента» и действие рядом с суммой в «Оплате» (владелец 29.12.2026). */
export const caseCostWords = {
  amount: "Стоимость договора",
  amountHint: moneyInputWords.hint,
  currency: "Валюта",
  edit: "Изменить",
  set: "Указать стоимость",
  notLoaded: "Стоимость сейчас не загрузилась. Закройте окно и откройте снова.",
  contactSaved: "Имя и контакты сохранены.",
  costSaved: "Стоимость сохранена.",
  contactNotSaved: "Имя и контакты не сохранены.",
  costNotSaved: "Стоимость не сохранена.",
  invalid: {
    amount: "Стоимость — число, например 1800 или 1800,50.",
    too_large: `${moneyInputWords.tooLarge}.`,
    empty: "Укажите стоимость: стереть её нельзя.",
    below_paid: "Стоимость меньше уже оплаченного.",
    currency: "Стоимость в этой валюте здесь не меняется.",
  },
  refusals: {
    forbidden: "Нет доступа для этого действия.",
    invalid: "Проверьте сумму и валюту.",
    stale: "Стоимость уже изменил кто-то другой. Проверьте новую и сохраните ещё раз.",
    below_paid: "Стоимость меньше уже оплаченного.",
    currency_locked: "Валюту нельзя изменить после оплаты.",
    unavailable: "Результат неизвестен. Повторите сохранение.",
  },
} as const;

/**
 * Вкладка «Договор и оплата» (Э8.3, PLAN_CHANGES 28.09): сводка строками,
 * редкое — через «⋯» заголовка. Подписи пунктов «⋯» — они же заголовки
 * панелей. Предупреждения о шаблоне обращаются к тому, кто смотрит: кто
 * управляет шаблонами, получает действие; остальные — кто это сделает.
 */
export const caseMoneyWords = {
  title: "Договор и оплата",
  /** Процента на карточке дела нет: суммы разных валют не складываются (проверка 30.12.2026, №1), иначе считать не от чего. */
  noPercent: (basis?: string | null) => basis === "mixed" ? "разные валюты" : "плана платежей нет",
  more: "Ещё: договор и оплата",
  close: "Закрыть",
  panels: {
    contract: "Подготовка договора по шаблону",
    obligations: "Обязательства",
    stops: "Стопы",
    operations: "Дополнительные финансовые операции",
    service: "Служебные сведения",
  },
  rows: {
    cost: "Стоимость",
    contract: "Договор",
    paid: "Оплачено",
    remaining: "Остаток",
    /** Оплачено больше стоимости договора (проверка 30.12.2026, №14). */
    overpaid: "Переплата",
    /** 10.11.2026: стоимость не указана — остаток считается по графику платежей. */
    remainingBySchedule: "Осталось по графику",
    stop: "Финансовый стоп",
  },
  /** «График платежей» (10.11.2026): одна карточка вместо «Платежи» и «Оплаты и чеки». */
  schedule: {
    title: "График платежей",
    empty: "Графика нет. Добавьте платёж: сумму и срок.",
    archivedPayments: "Оплаты по архивным платежам",
    noReceipt: "чека нет",
    /** «В графике: 1 000 USD из 1 500 USD» — сумма платежей не равна стоимости. */
    againstCost: "В графике",
    overpaid: "переплата в",
    /** Строка остатка частично оплаченного платежа: «Второй платёж · остаток из 1 500 USD» — не второй платёж с тем же названием. */
    remainderOf: "остаток из",
  },
  /**
   * Одна карточка «Оплата» (13.11.2026): сводка, договор и график в одном месте.
   * Прежние команды те же; «Удалить» — это архив неоплаченного платежа, не стирание истории.
   */
  pay: {
    title: "Оплата",
    add: "+ Платёж",
    cost: "стоимость",
    paid: "Оплачено",
    left: "Осталось",
    contract: "Договор:",
    upload: "Загрузить",
    replace: "Заменить",
    fileLimits: "PDF, JPEG, PNG · до 25 МБ",
    columns: { date: "Дата", amount: "Сумма", status: "Статус", receipt: "Чек" },
    status: { paid: "Оплачено", expected: "Ожидается", overdue: "Просрочено", refund: "Возврат" },
    markPaid: "Отметить оплату",
    markPaidMenu: "Отметить оплаченным",
    edit: "Изменить",
    editPaid: "Изменить название и срок",
    remove: "Удалить",
    removeConfirm: "Убрать этот платёж из графика?",
    removeRemainderConfirm: (left: string, paid: string) => `Убрать остаток ${left}? Оплаченные ${paid} останутся.`,
    rowActions: "Действия со строкой",
    rowPayment: (label: string, amount: string, day: string) => `${label}, оплата ${amount} ${day}`,
    rowRefund: (label: string, amount: string, day: string) => `${label}, возврат ${amount} ${day}`,
    terms: "Условия продажи",
    editCost: "Изменить стоимость",
    alreadyPaid: "Уже оплачен",
    planned: "Запланирован",
    mode: "Тип платежа",
    date: "Дата",
    amount: "Сумма",
    currency: "Валюта",
    name: "Название",
    receipt: "Чек",
    save: "Сохранить",
    cancel: "Отмена",
    saving: "Сохраняем…",
    pickReceipt: "Выбрать чек",
    needPlan: "Сначала запланируйте платёж: оплата записывается на него.",
    whichPlan: "Платёж",
    studentReceipts: "Чеки на проверке",
    studentReceiptsNote: "Студент приложил чек. Пока вы его не приняли, деньги не засчитаны.",
  },
  /** «Удалить» любой строки «Оплаты» и «Удалённые» с «Вернуть» (владелец 29.12.2026). */
  removal: {
    confirmPayment: (amount: string) => `Убрать оплату ${amount}? Платёж снова станет «Ожидается», долг вырастет.`,
    confirmRefund: (amount: string) => `Убрать возврат ${amount}? Оплаченная сумма снова вырастет.`,
    returnNote: "Вернуть можно в «Удалённых».",
    refresh: "Обновить страницу",
    done: {
      unpaid_plan: (amount: string) => `Платёж ${amount} убран из графика.`,
      remainder: (amount: string) => `Остаток ${amount} убран.`,
      payment: (amount: string) => `Оплата ${amount} убрана.`,
      refund: (amount: string) => `Возврат ${amount} убран.`,
    },
    restored: {
      unpaid_plan: (amount: string) => `Платёж ${amount} возвращён в график.`,
      remainder: (amount: string) => `Остаток ${amount} возвращён.`,
      payment: (amount: string) => `Оплата ${amount} возвращена.`,
      refund: (amount: string) => `Возврат ${amount} снова в деле.`,
    },
    deleteRefusals: {
      forbidden: "Нет доступа для этого действия.",
      changed: "Строку уже изменил кто-то другой. Обновите страницу и проверьте сумму.",
      blocked: "Эту строку убрать нельзя. Обновите страницу.",
      invalid: "Удалить не получилось. Обновите страницу и проверьте строку.",
      unavailable: "Результат неизвестен. Нажмите «Удалить» ещё раз: дважды строка не уберётся.",
    },
    restoreRefusals: {
      forbidden: "Нет доступа для этого действия.",
      changed: "Запись уже изменил кто-то другой. Обновите страницу.",
      blocked: "Вернуть уже нельзя: платёж изменился. Обновите страницу.",
      invalid: "Вернуть не получилось. Обновите страницу.",
      unavailable: "Результат неизвестен. Нажмите «Вернуть» ещё раз: дважды строка не вернётся.",
    },
    menu: (count: number) => `Удалённые (${count})`,
    title: "Удалённые",
    empty: "Удалённых записей нет.",
    kinds: { unpaid_plan: "Платёж из графика", remainder: "Остаток", payment: "Оплата", refund: "Возврат" },
    deletedBy: "Удалено:",
    receipts: (count: number) => (count === 1 ? "с чеком" : `чеков: ${count}`),
    restore: "Вернуть",
    restoring: "Возвращаем…",
    /** Коды причин из базы (505); незнакомый код на экран не попадает. */
    deleteBlocked: {
      has_refund: "У этой оплаты есть возврат. Сначала уберите возврат, потом оплату.",
      resolved_stop_factor: "Этой оплатой снят финансовый стоп, убрать её нельзя. Если она записана по ошибке, напишите администратору.",
      active_stop_factor: "На этом платеже стоит финансовый стоп. Сначала снимите стоп, потом уберите платёж.",
      over_row_amount: "Без этого возврата оплачено стало бы больше суммы платежа. Сначала уберите лишнюю оплату.",
    } as Readonly<Record<string, string>>,
    blocked: {
      row_changed: "Платёж изменили после удаления, вернуть эту запись нельзя. Если сумма нужна, добавьте её заново.",
      row_deleted: "Сначала верните из этого списка сам платёж из графика.",
      over_row_amount: "Оплачено стало бы больше суммы платежа. Сначала уберите лишнюю оплату по этому платежу.",
      currency_changed: "У платежа теперь другая валюта, вернуть эту запись нельзя. Запишите оплату заново.",
      payment_deleted: "Сначала верните оплату, по которой сделан этот возврат.",
      refund_exceeds_payment: "Возвраты стали бы больше самой оплаты. Сначала уберите другой возврат по ней.",
    } as Readonly<Record<string, string>>,
    blockedFallback: "Сейчас вернуть нельзя.",
  },
  financeHidden: "Суммы и оплаты по делу вашей роли не видны.",
  financeUnavailable: "Финансовые данные сейчас недоступны. Обновите страницу; новые финансовые операции пока остановлены.",
  noCase: "Дела ещё нет: договор и оплаты ведутся в деле после передачи в поступление.",
  template: {
    /** Кто не управляет шаблонами: кто это сделает. */
    missingForStaff: "Шаблона договора нет — его добавляет Администратор.",
    unapprovedForStaff: "Утверждённого шаблона договора нет — его утверждает Администратор.",
    /** Администратор: что сделать самому. В CRM нет экрана источников — это сказано прямо. */
    missingNoSource: "Шаблона договора нет — нужен проверенный источник шаблона.",
    /** Раскрытие «Создать версию шаблона» стоит прямо под предупреждением — вторая ссылка не нужна. */
    missingForAdmin: "Шаблона договора нет — создайте его в «Создать версию шаблона» ниже.",
    unapprovedForAdmin: "Утверждённого шаблона договора нет — утвердите версию в «Шаблоны договора» ниже.",
    listLink: "Шаблоны договора",
  },
} as const;

/**
 * «Настройки → Интеграции → Подключение WhatsApp» (решение владельца
 * 20.10.2026): состояние сессии WhatsApp словом и все тексты блока. Слова
 * состояния — ровно три; всё, чего в списке нет (`UNREACHABLE`, статусы
 * ключей доступа, любое новое слово провайдера), слова не получает, и блок
 * чип не рисует.
 */
export type WhatsAppConnectionTone = "ok" | "warn" | "danger";

export function whatsappConnectionState(
  status: string | null | undefined,
): Readonly<{ label: string; tone: WhatsAppConnectionTone }> | null {
  switch (status) {
    case "WORKING": return { label: "Подключено", tone: "ok" };
    case "STOPPED":
    case "STARTING":
    case "SCAN_QR_CODE": return { label: "Ожидает подключения", tone: "warn" };
    case "FAILED": return { label: "Ошибка — нужно подключить заново", tone: "danger" };
    default: return null;
  }
}

export const whatsappConnectWords = {
  title: "Подключение WhatsApp",
  lead: "Привязка рабочего номера к CRM. Подключайте, когда входящие перестали приходить или номер нужно привязать заново.",
  stateLabel: "Состояние",
  stateUnknown: "Состояние сейчас определить не удалось.",
  working: "WhatsApp подключён, входящие и ответы работают. Отключить номер из CRM нельзя.",
  previewOnly: "В просмотре роли подключение не меняется. Выйдите из просмотра, чтобы подключить.",
  connect: {
    button: "Подключить",
    busy: "Подключаем…",
    hint: "Покажем QR-код. Его нужно отсканировать телефоном, где стоит рабочий номер.",
    starting: "Запускаем подключение, это занимает несколько секунд.",
    waitingQr: "Ждём QR-код…",
    scanTitle: "Отсканируйте QR-код",
    scanSteps: "WhatsApp → Связанные устройства → Привязать устройство → наведите камеру на QR-код. Код обновляется сам.",
    qrAlt: "QR-код для привязки WhatsApp",
    connected: "Готово: WhatsApp подключён.",
    windowEnded: "Время подключения вышло. Нажмите «Подключить» ещё раз.",
  },
  code: {
    title: "Код по номеру телефона",
    hint: "Если QR отсканировать нечем — например, вы открыли CRM на самом телефоне.",
    phoneLabel: "Номер телефона с WhatsApp",
    phoneHint: "С кодом страны. Номер никуда не сохраняется.",
    phonePlaceholder: "+код страны и номер",
    button: "Получить код",
    busy: "Запрашиваем код…",
    resultTitle: "Ваш код",
    steps: "В WhatsApp на телефоне: Связанные устройства → Привязать устройство → Связать по номеру телефона → введите этот код.",
    expired: "Код устарел. Получите новый.",
  },
  errors: {
    authentication_required: "Сессия входа закончилась. Войдите заново.",
    forbidden: "Подключение WhatsApp доступно только администратору.",
    preview: "В просмотре роли подключение не меняется.",
    invalid_request: "Запрос не принят. Обновите страницу и повторите.",
    invalid_phone: "Проверьте номер: международный формат, от 8 до 15 цифр, например +996 и номер.",
    rate_limited: "Слишком часто. Подождите немного и повторите.",
    busy: "Подключение уже запускается. Подождите несколько секунд.",
    already_connected: "WhatsApp уже подключён, код не нужен.",
    session_missing: "Сессия WhatsApp на сервере не найдена. Это работа технического специалиста.",
    session_not_ready: "Сессия ещё запускается. Повторите через несколько секунд.",
    phone_rejected: "WhatsApp не принял этот номер. Проверьте код страны и цифры, номер должен быть зарегистрирован в WhatsApp.",
    provider_unreachable: "Сервис WhatsApp не отвечает. Повторите позже или обратитесь к техническому специалисту.",
    provider_unavailable: "Сервис WhatsApp ответил ошибкой. Повторите позже.",
    unavailable: "Не удалось выполнить действие. Повторите через минуту.",
  },
} as const;

/** «Слишком часто» с числом секунд до следующей попытки (сервер сам знает, сколько осталось). */
export function whatsappRateLimited(seconds: number): string {
  return `Слишком часто. Повторите через ${seconds} с.`;
}

/** Слово об отказе по коду; неизвестный код слова не получает. */
export function whatsappConnectError(code: string | null | undefined): string | null {
  return code && Object.hasOwn(whatsappConnectWords.errors, code)
    ? whatsappConnectWords.errors[code as keyof typeof whatsappConnectWords.errors]
    : null;
}


/* -------------------------------------------------------------------------------------------------------------------
 * «Факты компании» («мозг компании», миграция 381): слова экрана «База знаний → Факты». Тема факта — ключ вида
 * `course.sat.group`: людям показывается название, ключ идёт мелко рядом. Для темы без названия берётся слово группы
 * (первая часть ключа), сырой ключ заголовком не бывает.
 * ----------------------------------------------------------------------------------------------------------------- */
const COMPANY_FACT_TOPIC_TITLE: Readonly<Record<string, string>> = {
  "course.sat.group": "Курс SAT: группа и цена",
  "course.ielts.group": "Курс IELTS: группа и цена",
  "course.group.size": "Курсы: размер группы",
  "course.discount.last_seats": "Курсы: скидка на последние места",
  "course.trial.free": "Курсы: бесплатный пробный урок",
  "course.goal.results": "Курсы: цель и результат",
  "course.exams.registration": "Курсы: регистрация на экзамены",
  "course.csca.prep": "Курс подготовки к CSCA",
  "course.schedule.source": "Курсы: даты и расписание потока",
  "promise.admission": "Обещания: поступление и виза",
  "promise.consultation.free": "Обещания: бесплатная консультация",
  "promise.refund_installment": "Обещания: возврат и рассрочка",
  "promise.discount_not_scholarship": "Обещания: скидка агента не стипендия",
  "metric.funnel.stuck_lead": "Воронка: застрявший лид",
  "promise.cn.applications_by_evo": "Китай: кто подаёт заявки",
  "promise.cn.response_times": "Китай: сроки ответа куратора и студента",
  "process.cn.application_form": "Китай: анкета вуза",
  "process.cn.universities_count": "Китай: сколько вузов подавать",
  "exam.cn.csca": "Китай: экзамен CSCA",
  "exam.cn.language_scores": "Китай: языковые экзамены и баллы",
  "calendar.cn.intake_2027.2026_10": "Китай, набор 2027: октябрь 2026",
  "calendar.cn.intake_2027.2026_11": "Китай, набор 2027: ноябрь 2026",
  "calendar.cn.intake_2027.2026_11_12": "Китай, набор 2027: ноябрь-декабрь 2026",
  "calendar.cn.intake_2027.2026_12": "Китай, набор 2027: декабрь 2026",
  "calendar.cn.intake_2027.2027_01": "Китай, набор 2027: до января 2027",
  "calendar.cn.intake_2027.2027_02_04": "Китай, набор 2027: февраль-апрель 2027",
  "calendar.cn.intake_2027.2027_05_07": "Китай, набор 2027: май-июль 2027",
  "calendar.cn.intake_2027.2027_07_08": "Китай, набор 2027: июль-август 2027",
  "calendar.cn.intake_2027.2027_09": "Китай, набор 2027: сентябрь 2027",
  "calendar.cn.intake_2027.csc_window": "Китай, набор 2027: стипендия CSC",
  "calendar.cn.intake_2027.exam_registration_risk": "Китай, набор 2027: риск без регистрации на экзамен",
  "calendar.cn.intake_2027.minor_age_cutoff": "Китай, набор 2027: порог возраста 18 лет",
  "docs.cn.package": "Китай: пакет документов",
  "docs.cn.passport": "Китай: загранпаспорт",
  "docs.cn.photos": "Китай: фотографии",
  "docs.cn.medical": "Китай: медицинская справка",
  "docs.cn.transcript": "Китай: аттестат и справка с места учёбы",
  "docs.cn.police_certificate": "Китай: справка о несудимости",
  "docs.cn.recommendation_letters": "Китай: рекомендательные письма",
  "docs.cn.bank_statement": "Китай: банковская справка, сумма",
  "docs.cn.parents_data": "Китай: данные родителей",
  "docs.cn.minor_extra": "Китай: документы для младше 18 лет",
  "visa.cn.x1_x2": "Китай: виза X1 и X2",
  "visa.cn.preliminary_vs_offer": "Китай: предварительное решение и зачисление",
  "arrival.cn.checklist": "Китай: выезд, чек-лист",
  "arrival.cn.after_arrival": "Китай: после прилёта",
  "promise.my.applications_by_evo": "Малайзия: кто подаёт заявки",
  "docs.my.school_certificate": "Малайзия: аттестат",
  "docs.my.photo": "Малайзия: фотография",
  "docs.my.passport": "Малайзия: загранпаспорт",
  "docs.my.hdf": "Малайзия: форма HDF",
  "docs.my.english": "Малайзия: подтверждение английского",
  "docs.my.minor": "Малайзия: документы до 18 лет",
  "docs.my.school_issues": "Малайзия: вопросы к школьным документам",
  "uni.my.inti": "Малайзия: INTI, порядок подачи",
  "uni.my.sunway": "Малайзия: Sunway, порядок подачи",
  "uni.my.taylors": "Малайзия: Taylor's, порядок подачи",
  "uni.my.mmu": "Малайзия: MMU, порядок подачи",
  "uni.my.ucsi": "Малайзия: UCSI, порядок подачи",
  "uni.my.apu": "Малайзия: APU, порядок подачи",
  "uni.my.alfa": "Малайзия: Alfa, порядок подачи",
  "uni.my.subject_guide": "Малайзия: какие вузы по направлениям",
  "visa.my.eval": "Малайзия: eVAL (EMGS)",
  "visa.my.sev": "Малайзия: виза SEV",
  "visa.my.mdac": "Малайзия: карта прибытия MDAC",
  "arrival.my.print_list": "Малайзия: что распечатать перед вылетом",
  "arrival.my.notice_deadlines": "Малайзия: когда уведомить университет о прилёте",
  "arrival.my.after_arrival": "Малайзия: после прилёта",
  "housing.my.dorms": "Малайзия: жильё",
  "payments.my.rules": "Малайзия: платежи",
};

const COMPANY_FACT_GROUP_TITLE: Readonly<Record<string, string>> = {
  course: "Курсы", promise: "Обещания", calendar: "Календарь", docs: "Документы", visa: "Виза", exam: "Экзамены",
  process: "Порядок работы", arrival: "Прилёт и выезд", uni: "Университеты", housing: "Жильё", payments: "Платежи",
  metric: "Показатели",
};

/** Название группы фактов — первая часть темы («Курсы», «Виза»); незнакомая группа — «Другие факты». */
export const companyFactGroupTitle = (group: string): string => COMPANY_FACT_GROUP_TITLE[group] ?? "Другие факты";

/** Название темы факта словами: своё название, иначе слово группы («Курсы», «Календарь»), иначе «Факт». */
export function companyFactTopicTitle(topic: string): string {
  const own = COMPANY_FACT_TOPIC_TITLE[topic];
  if (own) return own;
  return COMPANY_FACT_GROUP_TITLE[topic.split(".")[0] ?? ""] ?? "Факт";
}

/** Темы, у которых есть своё название (тест сверяет их с посевом миграции 381). */
export const companyFactTopicKeys = (): readonly string[] => Object.keys(COMPANY_FACT_TOPIC_TITLE);

export const companyFactWords = {
  title: "Факты компании",
  intro: "Проверенные факты: цены, условия курсов, обещания, календари и сроки. ИИ-агенты берут их отсюда, а не из своих инструкций: дату или цену меняют в одном месте.",
  add: "Добавить факт",
  edit: "Изменить",
  verify: "Проверено",
  verifyToday: "Проверено сегодня",
  retire: "Снять",
  retireHint: "Снятый факт агенты больше не видят. Его можно найти в «Показать снятые».",
  showRetired: "Показать снятые",
  topic: "Тема",
  statement: "Текст",
  statementRu: "Текст по-русски",
  statementKy: "Текст по-кыргызски (необязательно)",
  statementEn: "Текст по-английски (необязательно)",
  clientPrice: "Цена для клиента (необязательно)",
  clientPriceExample: "от 1 000 $",
  clientWordingExample: "Стоимость от 1 000 $, точную сумму назовёт менеджер",
  clientWording: "Как сказать цену клиенту (необязательно)",
  internalPrice: "Внутренняя цена (необязательно)",
  internalPriceHint: "Клиенту её не называет ни помощник, ни агент продаж.",
  audience: "Кому",
  source: "Источник",
  sourceRef: "Где подтверждено",
  verifiedAt: "Проверено",
  topicKey: "Ключ темы (латиницей, через точки: course.sat.group)",
  topicKeyHint: "Одна тема и одна аудитория — один действующий факт.",
  search: "Найти факт",
  list: "Список фактов",
  empty: "Фактов пока нет. Добавьте первый, и агенты начнут его видеть.",
  saved: "Сохранено.",
  unchanged: "Без изменений.",
  retired: "Факт снят.",
  history: "Предыдущая версия",
  verifiedBy: (name: string | null) => (name ? `Проверил: ${name}` : "Перенесён из инструкции"),
  readOnly: "Правка фактов доступна тем, у кого есть право управлять ИИ-агентами. Вы можете читать.",
  denied: "Факты компании видят сотрудники с доступом к ИИ-агентам.",
  notReady: "Раздел готовится.",
  unavailable: "Не удалось прочитать факты. Попробуйте ещё раз.",
  truncated: "Показана часть фактов. Сузьте поиск, чтобы найти нужный.",
  verifyCheckbox: "Проверено сегодня: текст актуален",
  verifyCheckboxCreate: "Подтверждаю: факт проверен сегодня",
  refresh: "Обновить",
  actions: "Действия",
  retiredBadge: "Снят",
  save: "Сохранить",
  saving: "Сохраняем…",
  done: "Готово",
  cancel: "Отмена",
  retireConfirm: "Да, снять факт",
  retiring: "Снимаем…",
  verifying: "Проверяем…",
  langKy: "KY",
  langEn: "EN",
} as const;

/** «Настройки → Видео» (миграция 390): ролики к пунктам пути студента. Ключ ролика на экран не попадает. */
export const timelineVideoWords = {
  title: "Видео в пути студента",
  intro: "Ролики к пунктам пути. Какие пункты ждут видео, задаёт сам путь: здесь загружают файл или вставляют ссылку.",
  list: "Видео пути",
  search: "Найти видео",
  empty: "В пути пока нет пунктов с видео.",
  name: "Видео",
  where: "Где",
  state: "Состояние",
  actions: "Действия",
  open: "Загрузить",
  change: "Изменить",
  notInTimeline: "Пункта с этим видео в пути больше нет",
  step: (order: number) => `шаг ${order}`,
  titleRu: "Название по-русски",
  titleKy: "Название по-кыргызски",
  credit: "Автор видео",
  creditHint: "Необязательно. Под видео будет строка «Видео: <автор>».",
  source: "Источник",
  sourceFile: "Файл mp4",
  sourceLink: "Ссылка",
  sourceKeep: "Оставить как есть",
  fileHint: "MP4 до 50 МБ. Сожмите ролик до 720p перед загрузкой.",
  linkHint: "Прямая ссылка https на .mp4 или ссылка YouTube.",
  linkLabel: "Ссылка на видео",
  pickFile: "Выбрать файл",
  save: "Сохранить",
  saving: "Сохраняем…",
  uploading: (percent: number) => `Загружаем… ${percent}%`,
  saved: "Сохранено. Студенты видят новое видео.",
  retire: "Снять видео",
  retireConfirm: "Да, снять видео",
  cancel: "Отмена",
  retiring: "Снимаем…",
  retired: "Видео снято. Ссылка из пути пропадёт.",
  retireHint: "После снятия ссылки на это видео в пути нет, пока не загрузят новое.",
  readOnly: "В режиме просмотра роли видео не меняются.",
  forbidden: "Видео меняет только администратор.",
  notReady: "Раздел готовится.",
  unavailable: "Не удалось прочитать видео. Обновите страницу.",
  updated: (when: string, who: string | null) => `Изменено ${when}${who ? ` · ${who}` : ""}. История - в «Журнале действий».`,
} as const;

export const TIMELINE_VIDEO_STATE_WORD: Readonly<Record<string, string>> = {
  none: "Нет видео",
  file: "Файл",
  mp4_url: "Ссылка на mp4",
  youtube: "YouTube",
  retired: "Снято",
};

/** Ответ загрузки и действий -> фраза; неизвестный код - общая фраза с безопасным повтором. */
export const TIMELINE_VIDEO_ERROR_WORD: Readonly<Record<string, string>> = {
  file_too_large: "Файл больше 50 МБ или пустой.",
  unsupported_mime_type: "Нужен файл MP4.",
  file_signature_mismatch: "Файл не похож на MP4. Выберите другой.",
  timeline_video_forbidden: "Видео меняет только администратор.",
  forbidden: "Видео меняет только администратор.",
  timeline_video_unknown_key: "Этого пункта в пути больше нет. Обновите страницу.",
  unknown_key: "Этого пункта в пути больше нет. Обновите страницу.",
  timeline_video_invalid: "Проверьте названия (до 200 знаков), автора (до 120) и источник.",
  invalid: "Проверьте названия (до 200 знаков), автора (до 120) и источник.",
  bad_link: "Нужна прямая ссылка https на .mp4 или ссылка YouTube.",
  no_file: "Выберите файл MP4.",
  no_link: "Вставьте ссылку.",
};
export const TIMELINE_VIDEO_RETRY = "Не удалось сохранить. Повторите: повтор безопасен.";

export const COMPANY_FACT_AUDIENCE_WORD: Readonly<Record<string, string>> = {
  client: "Клиентский",
  internal: "Внутренний",
};
export const COMPANY_FACT_AUDIENCE_HINT: Readonly<Record<string, string>> = {
  client: "Агент может сказать это клиенту или студенту.",
  internal: "Только для работы агента и сотрудников, клиенту не пересказывается.",
};
export const COMPANY_FACT_SOURCE_WORD: Readonly<Record<string, string>> = {
  owner: "Слова владельца",
  agent_instruction: "Инструкция агента",
  kb_node: "База знаний",
  catalog_cost: "Каталог: стоимость",
  timeline: "Календарь страны",
  contract: "Договор",
};
/** Слова ответа формы факта; ключи — `CompanyFactFormState["status"]`. */
export const COMPANY_FACT_FORM_MESSAGE: Readonly<Record<string, string>> = {
  idle: "",
  saved: "Сохранено.",
  unchanged: "Без изменений.",
  retired: "Факт снят.",
  forbidden: "Править факты могут сотрудники с правом управлять ИИ-агентами.",
  invalid: `Не удалось принять значения. Проверьте поля: тема латиницей через точки, текст не длиннее ${COMPANY_FACT_LIMITS.statementMaxChars} знаков. Если нажимали «Проверено», обновите страницу и повторите.`,
  verification_required: "Изменили текст: отметьте «Проверено сегодня».",
  topic_exists: "Такой факт для этой темы и аудитории уже есть. Измените его в списке.",
  stale: "Факт уже изменили или сняли. Обновите страницу.",
  not_found: "Факт не найден. Обновите страницу.",
  request_conflict: "Этот запрос уже отправлен с другими значениями. Обновите страницу.",
  not_ready: "Раздел готовится.",
  unavailable: "Не удалось сохранить. Попробуйте ещё раз.",
};

/**
 * Названия задач «Сторожа сроков» (migration 380, `platform_private.case_deadline_watch_title`). Задачу пишет SQL, поэтому
 * слова лежат и там; равенство двух копий проверяет tests/case-deadline-watch.test.mjs. `{detail}` — документ или платёж в
 * кавычках, `{date}` — дата дд.мм.гггг.
 */
export const CASE_DEADLINE_WATCH_TITLES = {
  slot_due: "Срок документа — {detail}: {date}",
  deadline_due: "Срок заявки или визы — {detail}: {date}",
  tranche_overdue: "Платёж просрочен — {detail}: срок был {date}",
} as const;

/**
 * «Предложить шаг» и «Передача» на карточке дела (миграция 383, решение владельца 28.11.2026): агент предлагает, человек
 * принимает. Слова строки предложения под «Шаг не задан», кнопок и блока передачи; ключи и коды людям не показываются.
 */
export const agentSuggestionWords = {
  /** Кнопка рядом с «Задать шаг». */
  suggest: "Предложить шаг",
  /** Пока агент работает: без движения и без спешки, страница сама подхватит ответ. */
  starting: "Запускаем агента…",
  thinking: "Агент думает…",
  /** Опрос запуска не отвечает: не «агент ещё работает», а честное «не знаем». */
  pollLost: "Не удалось узнать, чем закончилась работа агента. Обновите страницу чуть позже.",
  /** Агент закончил, предложения нет (не нашёл, что предложить, или отклонила база). */
  noProposal: "Агент не предложил шага. Попробуйте ещё раз или задайте шаг сами.",
  suggestionUnread: "Не удалось прочитать предложение агента. Обновите страницу, чтобы повторить.",
  stillWorking: "Агент ещё работает. Обновите страницу чуть позже.",
  proposalLabel: "Агент предлагает",
  due: "срок",
  assignee: "исполнитель",
  why: "Почему",
  accept: "Принять",
  accepting: "Принимаем…",
  dismiss: "Не то",
  dismissing: "Отправляем…",
  dismissReasonLabel: "Что не так (необязательно)",
  dismissSend: "Отправить",
  dismissCancel: "Отмена",
  accepted: "Шаг принят и записан в дело.",
  dismissed: "Предложение убрано.",
} as const;

/** Итог «Принять» / «Не то»; для неизвестного исхода форма повторяет тот же запрос (сервер не запишет шаг дважды). */
export function agentSuggestionOutcome(value: string): string | null {
  const labels: Record<string, string> = {
    accepted: agentSuggestionWords.accepted,
    dismissed: agentSuggestionWords.dismissed,
    forbidden: "Нет права менять следующий шаг этого дела.",
    preview: "В просмотре интерфейса роли изменения не сохраняются.",
    invalid: "Проверьте данные и повторите.",
    stale: "Дело уже изменили: другой сотрудник, другая вкладка или правка дела. Обновите страницу и примите предложение ещё раз.",
    not_active: "Дело не в работе: следующий шаг задаётся только делу в работе.",
    gone: "Это предложение уже обработано или заменено новым. Обновите страницу.",
    request_conflict: "Этот запрос уже использован с другими данными. Нажмите ещё раз.",
    unavailable: "Не удалось подтвердить сохранение. Повторите: повтор не запишет шаг дважды.",
  };
  return labels[value] ?? null;
}

/**
 * «Предложения агента» по делу (документ, сроки, вуз, этап): агент предлагает, сотрудник принимает. Клиенту агент ничего не
 * пишет сам; замечание к документу студент увидит, только если сотрудник его принял.
 */
export const agentProposalWords = {
  title: "Предложения агента",
  unread: "Не удалось прочитать предложения агента. Обновите страницу, чтобы повторить.",
  approve: "Принять документ",
  correction: "Вернуть на исправление",
  remark: "Замечание студенту",
  deadline: "Срок документов до",
  university: "Добавить вуз в «Подготовку»",
  stage: "Перевести дело",
  unknownStage: "другой этап",
  offBoard: "Такого этапа нет на доске этой страны.",
  outdated: "Дело уже изменилось — принять нельзя.",
  done: "Предложений не осталось.",
  more: "и ещё",
} as const;

/** Итог решения по предложению. «accepted» зависит от вида предложения, остальное — общее. */
export function agentProposalOutcome(value: string, kind?: string): string | null {
  if (value === "accepted") {
    if (kind === "document_review") return "Решение по документу записано.";
    if (kind === "document_deadline") return "Сроки записаны.";
    if (kind === "university") return "Вуз добавлен в «Подготовку».";
    if (kind === "stage") return "Дело переведено на этап.";
    return "Принято.";
  }
  const labels: Record<string, string> = {
    dismissed: "Предложение убрано.",
    forbidden: "Нет права на это действие по делу.",
    preview: "В просмотре интерфейса роли изменения не сохраняются.",
    invalid: "Проверьте данные и повторите.",
    off_board: agentProposalWords.offBoard,
    stale: agentProposalWords.outdated,
    gone: "Это предложение уже обработано или заменено новым. Обновите страницу.",
    request_conflict: "Этот запрос уже использован с другими данными. Нажмите ещё раз.",
    file_unavailable: "Файл ещё не прошёл проверку — принять его пока нельзя.",
    notification_unavailable: "Уведомление студенту сейчас недоступно. Нужны активный доступ студента к делу и включённые уведомления портала.",
    unavailable: "Не удалось подтвердить сохранение. Обновите страницу и проверьте.",
  };
  return labels[value] ?? null;
}

/**
 * Строка события CRM в ленте чата: «Этап: Консультация · Бермет С.», «Ответственный: Айгерим С.»,
 * «Задача: Позвонить завтра». Время дописывает лента. Код события постоянный (миграция 432); неизвестный код,
 * неизвестный этап или пустое имя — `null`, строки нет (сырой ключ на экран не попадает).
 */
export function leadTimelineLine(
  code: string,
  payload: Readonly<Record<string, string | null>>,
  actorName: string | null,
): string | null {
  const actor = actorName && actorName.trim() !== "" ? shortPersonName(actorName) : null;
  const withActor = (head: string) => (actor ? `${head} · ${actor}` : head);
  switch (code) {
    case "stage_changed": {
      const stage = salesStage(payload.stageKey);
      return stage ? withActor(`Этап: ${stage}`) : null;
    }
    case "owner_changed": {
      const owner = payload.ownerName?.trim();
      const removed = payload.ownerRemoved === "true";
      if (!owner && !removed) return null;
      // Причину передачи пишет сотрудник (518). Постоянный код вместо слов («sales_workflow_update») на экран не идёт.
      const reason = payload.reason?.trim();
      const said = reason && !/^[a-z0-9]+(?:[_.:-][a-z0-9]+)+$/u.test(reason) ? ` · причина: ${reason}` : "";
      return `Ответственный: ${owner ? shortPersonName(owner) : "не назначен"}${said}`;
    }
    case "task_created": {
      const title = payload.title?.trim();
      return title ? `Задача: ${title}` : null;
    }
    case "task_done": {
      const title = payload.title?.trim();
      return title ? `Задача выполнена: ${title}` : null;
    }
    case "handoff_completed":
      return withActor("Передан в поступление");
    case "sale_conditions_saved":
      return withActor("Условия продажи сохранены");
    default:
      return null;
  }
}
