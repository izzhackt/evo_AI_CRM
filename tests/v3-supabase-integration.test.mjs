import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

test("V3 server adapters use the canonical Supabase runtime only", () => {
  const adapterDirectory = new URL("../src/lib/v3/", import.meta.url);
  const typescriptFiles = readdirSync(adapterDirectory)
    .filter((name) => name.endsWith(".ts"))
    .sort();
  assert.deepEqual(typescriptFiles, [
    "account-deletion-source.ts", // удаление аккаунта по запросу (280, 07.10.2026)
    "admissions-board-filters.ts", // фильтры «Воронки поступления» (04.12.2026): чистые правила без Supabase
    "admissions-board-return.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "admissions-board-search.ts", // поиск «Воронки поступления» (04.12.2026): чистый модуль без Supabase
    "admissions-direct-student-source.ts", // «Добавить студента» без отдела продаж (281, 16.10.2026)
    "admissions-pipeline-country.ts", // страна «Воронки поступления» по умолчанию (04.12.2026), чистые правила без Supabase
    "admissions-source.ts",
    "agent-proposal-view.ts", // «Предложения агента» в деле (31.12.2026): слова строк из разобранного ответа, без Supabase
    // «ИИ-агент» P1–P4 (06–07.10.2026): RPC «ИИ-агента» от имени сотрудника; P1–P3
    // не внесли свои файлы сюда, P4 вносит все вместе со своими.
    "ai-agent-autosend-source.ts",
    "ai-agent-autosend.ts",
    "ai-agent-channels.ts", // переключатели каналов помощника (ночной режим, 01.01.2027): разбор ответа базы, без Supabase
    "ai-agent-knowledge.ts",
    "ai-agent-memory.ts",
    "ai-agent-source.ts",
    "ai-agent.ts",
    "ai-agents-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "ai-agents-view.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    // Пакеты ночного автоответа (01.01.2027): разрешение администратора, чтение и действие сессией сотрудника.
    "ai-auto-packages-actions.ts",
    "ai-auto-packages-source.ts",
    "ai-auto-packages.ts",
    "ai-consent-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "assistant-knowledge-source.ts", // отметка страницы «Базы знаний» для помощника (533): ai_agent_kb_pages_v1 / ai_agent_kb_mark_v1
    "assistant-knowledge.ts", // разбор ответа и подписи отметки, без Supabase
    "b2b-gmail.ts", // общий ящик «Gmail для B2B» (02.01.2027): разбор состояния и слова, без Supabase
    "b2b-source.ts", // «Партнёры» (B2B, 31.12.2026): platform.b2b_board_v1 / b2b_partner_v1 / b2b_command_v1, session
    "b2b.ts", // «Партнёры»: разбор ответов, коды и слова, без Supabase
    "board-layout.ts", // #1053 (25.09.2026)
    "cabinet-wording.ts", // «Кабинет студента»: слова карточки дела (03.12.2026), чистый словарь без Supabase
    "calendar-contract.ts",
    "calendar-source.ts",
    "case-access-contract.ts",
    "case-agreement-source.ts",
    "case-anketa-save.ts", // «Анкета» в «Обзоре» (30.12.2026): порядок сохранения полей, чистый модуль без Supabase
    "case-anketa-view.ts", // «Анкета» в «Обзоре» (30.12.2026): что показать из полей анкеты и ответов портала, без Supabase
    "case-chat-message-search-source.ts", // «Переписка»: поиск по тексту сообщения (443, 11.12.2026): RPC сотрудника от его имени
    "case-chat-search.ts", // «Переписка»: поиск по тексту сообщения (443, 11.12.2026): чистая модель без Supabase
    "case-chat-source.ts",
    "case-event-words.ts", // строки «Истории» с кодами переноса и итогом закрытия (30.12.2026): чистые слова без Supabase
    "case-operations-source.ts",
    "case-removals-source.ts", // «Удалить» и «Вернуть» строк «Оплаты» (505, 29.12.2026): RPC сотрудника от его имени
    "case-tags-source.ts", // теги дела и сведения доски (397, 04.12.2026): RPC сотрудника от его имени
    "case-task-result-source.ts", // результат выполненной задачи по студенту (QA 30.12.2026): RPC сотрудника от его имени
    "case-work-source.ts",
    "catalog-geography-source.ts", // «Университеты» v2: город и стоимость в CRM (283, S3.5, 16.10.2026)
    "chat-focus.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "chinese-course-source.ts", // «Китайский»: курсы с записью в CRM (31.12.2026)
    "chinese-lesson-source.ts", // «Китайский»: урок и записи в CRM (417, 09.12.2026)
    "closed-leads-column.ts", // колонка «Проваленные» воронки (28.12.2026): запрос страницы к своему маршруту и склейка, без Supabase
    "command-palette-actions.ts", // #1085 (27.09.2026)
    "command-palette.ts", // #1085 (27.09.2026)
    "company-facts-source.ts", // «Факты компании» (381, 28.11.2026)
    "contract-fields.ts", // «Договор» из карточки лида (466, 26.12.2026): чистые поля и метки без Supabase
    "conversation-case-source.ts", // «Открыть дело» у чата куратора (492, 28.12.2026): RPC сотрудника от его имени
    "country-curators-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "department-reports-source.ts", // «Отделы» во вкладке «Отчётов» (411, 08.12.2026): platform.department_reports_v1, session
    "department-reports-view.ts", // 08.12.2026: чистые правила вкладки «Отделы» без Supabase
    "document-suggestions-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "finance-dashboard-source.ts", // дашборд «Финансового отчёта» (31.12.2026): platform.finance_schedule_v1, session
    "finance-dashboard.ts", // дашборд «Финансового отчёта» (31.12.2026): чистая раскладка готовых чтений, без Supabase
    "finance-entry-source.ts",
    "finance-expenses-actions.ts", // «Расходы» (01.01.2027): записать и отменить расход, выгрузить файл
    "finance-expenses-commands.ts", // «Расходы»: команды журнала, RPC сотрудника от его имени
    "finance-expenses-source.ts", // «Расходы»: platform.company_expenses_journal_v1, session
    "funnel-broadcast-contract.ts", // «Рассылка» из воронки (483, 27.12.2026): договор сервера и браузера, без Supabase
    "funnel-source.ts",
    "inbox-access.ts", // WhatsApp for every employee (06.10.2026): pure page decisions, no Supabase
    "inbox-calls-source.ts",
    "inbox-calls.ts",
    "inbox-href.ts",
    "inbox-lead-card-source.ts", // откроется ли карточка лида чата (№17, №22): RPC сотрудника от его имени
    "inbox-lead-card.ts", // то же: разбор ответа и что меняется в чате, без Supabase
    "inbox-lead-pane-edit.ts", // панель лида у чата «WhatsApp» (11.12.2026): правка полей через действия продажи
    "inbox-lead-pane-source.ts", // панель лида у чата «WhatsApp» (11.12.2026): чтение сотрудником от его имени
    "inbox-lead-pane.ts", // панель лида у чата «WhatsApp» (11.12.2026): чистая модель без Supabase
    "inbox-media-view.ts", // вид вложения во «WhatsApp» (Wazzup, 10.12.2026): чистое правило без Supabase
    "inbox-media.ts",
    "inbox-notes-source.ts", // заметки по лиду в ленте чата (26.12.2026): readCaseNotes сотрудника
    "inbox-notes.ts", // тип заметки ленты, без Supabase
    "inbox-presence.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "inbox-profile-link.ts",
    "inbox-quick-replies-actions.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "inbox-quick-replies-source.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "inbox-search.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "inbox-source.ts",
    "inbox-voice-player.ts", // плеер голосовых «WhatsApp» (11.12.2026): чистые правила без Supabase
    "inbox-wait.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "knowledge-library-source.ts", // #906 (20.09.2026)
    "knowledge-source.ts",
    "knowledge-surface.ts",
    "lead-cabinet-source.ts",
    "lead-channel-source.ts", // «Маркетинг» М1 (06.10.2026)
    "lead-contact-source.ts", // телефон и направление лида после создания (439, 11.12.2026): RPC сотрудника от его имени
    "lead-photos-source.ts", // фото лидов на карточках воронки (29.12.2026)
    "lead-sale-conditions-source.ts",
    "lead-timeline-source.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "lead-timeline.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "manual-lead-source.ts",
    "marketing-next-props.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "marketing-period.ts", // «Маркетинг» (31.12.2026): календарный месяц и «Прошлый месяц», чистое правило без Supabase
    "marketing-source.ts", // «Маркетинг» М1 (06.10.2026)
    "month-received-source.ts", // «Отчёты → Главное»: «Получено за месяц» (445, 14.12.2026): RPC сотрудника от его имени
    "navigation.ts",
    "onec-export-actions.ts", // выгрузка в 1С (31.12.2026): кнопка «Скачать для 1С», RPC сотрудника от его имени
    "onec-export-source.ts", // «выгружено до» для 1С, session
    "parent-phone-lookalikes-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "pending-receipts-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    // operations-source.ts retired by #1067 (26.09.2026): replaced by
    // today-source.ts / today-queue.ts / sales-dynamics-source.ts /
    // sales-board-funnel.ts below.
    "period.ts",
    "person-contact-source.ts", // «Изменить»: имя и контакты лида и студента (457, 23.12.2026): RPC от имени сотрудника
    "personal-calendar-contract.ts", // #963 (21.09.2026)
    "phone-access.ts", // телефон сотрудника (29.12.2026): у кого он есть, чистое правило без Supabase
    "phone-actions.ts", // телефон сотрудника (29.12.2026): ответственные для «Создать лида» со звонка
    "phone-source.ts", // телефон сотрудника (29.12.2026): RPC состояния от имени сотрудника
    "phone.ts", // телефон сотрудника (29.12.2026): формы ответов и слова, без Supabase
    "pipeline-query.ts", // адрес «Воронки продаж» с фильтрами (28.12.2026), чистые правила без Supabase
    "pipeline-return.ts", // #1064 (26.09.2026)
    "pipeline-source.ts",
    "pipeline-stage-ticks.ts", // этапы воронки галочками: разбор и запись `?stage=` (28.12.2026), чистые правила без Supabase
    "portal-source.ts",
    "portal-usage-source.ts", // заходы на портал для «Главного» «Отчётов» (410): platform.portal_usage_report_v1, session
    "possible-duplicates.ts", // предупреждение о дубле студента (07.11.2026)
    "profile-activity-parse.ts", // 03.12.2026: pure parser of the case journal RPC, split out of profile-activity-source.ts (no server-only, no I/O)
    "profile-activity-source.ts",
    "profile-route-load.ts",
    "profile-source.ts",
    "quick-replies-cache.ts",
    "quick-replies-editor-actions.ts", // экран «Быстрые ответы» (461, 26.12.2026)
    "quick-replies-editor-source.ts", // экран «Быстрые ответы» (461, 26.12.2026)
    "quick-replies-editor.ts", // экран «Быстрые ответы»: чистые правила без Supabase
    "quick-replies.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "quick-reply-chat.ts", // пакеты быстрых ответов в чате WhatsApp (29.12.2026): чистая логика, без Supabase
    "quick-reply-packages-actions.ts", // «Быстрые ответы»: сохранение пакета и команды (506, 29.12.2026)
    "quick-reply-packages-source.ts", // «Быстрые ответы»: чтение пакетов (506, 29.12.2026)
    "quick-reply-packages.ts", // пакеты быстрых ответов (506): пределы, типы файлов, разбор ответа, без Supabase
    "report-links-source.ts", // «Отчёты Looker Studio» (323, 27.10.2026): platform.organization_report_link_v1 / _save_v1, session
    "reports-overview.ts", // «Отчёты → Главное» (14.12.2026): чистая модель без Supabase
    "requests-queue-source.ts",
    "requests-source.ts",
    "requests-view.ts",
    "russian-amount.ts", // сумма прописью для «Договора» (26.12.2026): чистый модуль
    "sales-board-funnel.ts", // #1067 (26.09.2026)
    "sales-dynamics-source.ts", // #1067 (26.09.2026)
    "sales-evo-rate-source.ts", // «Курс EVO» отчёта продаж (427, 11.12.2026): platform.staff_sales_fx_rates_v1, session
    "sales-handoff-source.ts",
    "sales-numbers-source.ts",
    "sales-register-page.ts", // «Отчёт продаж»: общие чтения прежнего и «Нового вида» (27.10.2026)
    "sales-register-source.ts",
    "sales-stage.ts",
    "sales-unsorted-source.ts", // «Неразобранное» в воронке продаж (26.12.2026)
    "sales-unsorted.ts", // «Неразобранное» в воронке продаж (26.12.2026)
    "settings-health.ts", // #1064 (26.09.2026)
    "settings-journal-contract.ts",
    "settings-next-journal.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "settings-next-props.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "settings-source.ts",
    "shell-tabs.ts", // #1068 (26.09.2026)
    "staff-catalog-preparation-actions.ts", // #967 (21.09.2026)
    "staff-invitation-access.ts",
    "staff-notification-actions.ts",
    "staff-notification-source.ts",
    "staff-own-directions-source.ts", // свои направления сотрудника (393, 04.12.2026): RPC сотрудника от его имени
    "staff-requirements-editor-actions.ts", // #988 (21.09.2026)
    "staff-roles-contract.ts",
    "staff-task-source.ts",
    "staff-workspace-contract.ts",
    "staff-workspace-source.ts",
    "stages.ts", // #1070 (27.09.2026)
    "student-application-source.ts",
    "student-assessment-source.ts",
    "student-debts-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "student-info-fields.ts", // «Изменить»: поля разделов сведений студента (458, 23.12.2026): чистая модель без Supabase
    "student-receipts-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "student-search-readers.ts", // чтения Ctrl+K и предупреждения о дубле (07.11.2026)
    "students-coverage-source.ts", // #1050 (24.09.2026)
    "students-coverage.ts", // #1050 (24.09.2026)
    "students-queue-source.ts",
    "task-case-actions.ts",
    "task-composer-actions.ts", // #1085 (27.09.2026)
    "task-piles.ts", // «Задачи» цветными стопками (28.12.2026): чистый разбор прочитанных задач, без Supabase
    "task-queue.ts",
    "task-words.ts", // «Задачи» цветными стопками (28.12.2026): слова строки, без Supabase
    "team-chat-source.ts",
    "telephony-dial-source.ts", // «Позвонить» T7 (17.10.2026): whether the button is shown (platform.telephony_dial_options_v1, session)
    "telephony-dial.ts", // «Позвонить» T7 (17.10.2026): pure contract and words of the button, no Supabase
    "telephony-health.ts", // «Настройки → Телефония» T4b (17.10.2026): pure state words, no Supabase
    "telephony-lead-calls-source.ts", // звонки в «Ленте» лида T5 (295, 17.10.2026): platform.telephony_lead_calls_v1, session
    "telephony-lead-calls.ts", // звонки в «Ленте» лида T5 (17.10.2026): pure contract and words, no Supabase
    "telephony-report-source.ts", // блок «Звонки» в «Отчёте продаж» T10 (301, 17.10.2026): platform.telephony_report_v1, session
    "telephony-report.ts", // блок «Звонки» в «Отчёте продаж» T10 (17.10.2026): pure contract, no Supabase
    "telephony-request-calls-source.ts", // «Заявки → Звонки» (18.10.2026): исход последнего звонка лидов одним вызовом, platform.telephony_lead_calls_batch_v1 (368), session
    "telephony-settings.ts", // «Настройки → Телефония» T4b (17.10.2026): pure screen contract, no Supabase
    "telephony-task-leads-source.ts", // задача «Перезвонить клиенту» называет клиента (18.10.2026): тот же лид, что читает страница «Задач», session
    "timeline-videos-source.ts", // «Настройки → Видео» (390, 03.12.2026): RPC администратора от его имени; освобождённый объект удаляет service
    "today-inbox-source.ts", // «Сегодня»: все чаты без ответа (485, 28.12.2026): RPC сотрудника от его имени
    "today-inbox.ts", // «Сегодня»: разбор ответа 485, без Supabase
    "today-queue.ts", // #1067 (26.09.2026)
    "today-sales-actions.ts", // «Лиды и конверсия» на «Сегодня» (31.12.2026): список лидов за числом
    "today-sales-source.ts", // «Лиды и конверсия» (31.12.2026): RPC сотрудника от его имени
    "today-sales.ts", // «Лиды и конверсия» (31.12.2026): периоды, источники и счёт по строкам базы, без Supabase
    "today-source.ts", // #1067 (26.09.2026)
    "today-team.ts", // «Сегодня» по людям (27.12.2026): чистый разбор прочитанных строк по сотрудникам, без Supabase
    "today-view.ts", // «Сегодня» по людям (27.12.2026): чистая логика вкладок, чисел и слов строки, без Supabase
    "university-browse.ts", // «Университеты» карточками (28.12.2026): чистая логика фильтров, чисел и порядка, без Supabase
    "university-form-source.ts",
    "university-geo-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "university-source.ts",
    "university-view.ts",
    "wazzup-words.ts", // WhatsApp через Wazzup (325, W3, 27.10.2026): pure words and channel rules, no Supabase
    "website-lead-source.ts",
    "whatsapp-chat.ts", // «Продажи → WhatsApp» как чат (06.10.2026): pure chat logic, no Supabase
    "whatsapp-connect-contract.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "whatsapp-contact-source.ts", // WhatsApp name and number (278, 07.10.2026)
    "whatsapp-contact.ts", // WhatsApp name and number (278, 07.10.2026): pure title logic, no Supabase
    "wording.ts",
  ]);

  const adapterFiles = typescriptFiles.filter((name) =>
    name.endsWith("-source.ts"),
  );
  assert.deepEqual(adapterFiles, [
    "account-deletion-source.ts", // удаление аккаунта по запросу (280, 07.10.2026)
    "admissions-direct-student-source.ts", // «Добавить студента» без отдела продаж (281, 16.10.2026)
    "admissions-source.ts",
    "ai-agent-autosend-source.ts", // «ИИ-агент» P4 (07.10.2026)
    "ai-agent-source.ts", // «ИИ-агент» P1 (06.10.2026)
    "ai-agents-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "ai-auto-packages-source.ts", // пакеты ночного автоответа (01.01.2027): RPC сотрудника от его имени
    "ai-consent-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "assistant-knowledge-source.ts", // отметка страницы «Базы знаний» для помощника (533): ai_agent_kb_pages_v1 / ai_agent_kb_mark_v1
    "b2b-source.ts", // «Партнёры» (B2B, 31.12.2026): platform.b2b_board_v1 / b2b_partner_v1 / b2b_command_v1, session
    "calendar-source.ts",
    "case-agreement-source.ts",
    "case-chat-message-search-source.ts", // «Переписка»: поиск по тексту сообщения (443, 11.12.2026)
    "case-chat-source.ts",
    "case-operations-source.ts",
    "case-removals-source.ts", // «Удалить» и «Вернуть» строк «Оплаты» (505, 29.12.2026): RPC сотрудника от его имени
    "case-tags-source.ts", // теги дела и сведения доски (397, 04.12.2026): RPC сотрудника от его имени
    "case-task-result-source.ts", // результат выполненной задачи по студенту (QA 30.12.2026): RPC сотрудника от его имени
    "case-work-source.ts",
    "catalog-geography-source.ts", // «Университеты» v2 (283, S3.5, 16.10.2026)
    "chinese-course-source.ts", // «Китайский»: курсы с записью в CRM (31.12.2026)
    "chinese-lesson-source.ts", // «Китайский»: урок и записи в CRM (417, 09.12.2026)
    "company-facts-source.ts", // «Факты компании» (381, 28.11.2026): RPC сотрудника от его имени
    "conversation-case-source.ts", // «Открыть дело» у чата куратора (492, 28.12.2026): RPC сотрудника от его имени
    "country-curators-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "department-reports-source.ts", // 411 (08.12.2026)
    "document-suggestions-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "finance-dashboard-source.ts", // дашборд «Финансового отчёта» (31.12.2026): platform.finance_schedule_v1, session
    "finance-entry-source.ts",
    "finance-expenses-source.ts", // «Расходы» (01.01.2027): platform.company_expenses_journal_v1, session
    "funnel-source.ts",
    "inbox-calls-source.ts", // звонки в чате «WhatsApp» (26.12.2026): ворота перед telephony-lead-calls-source.ts
    "inbox-lead-card-source.ts", // откроется ли карточка лида чата (№17, №22)
    "inbox-lead-pane-source.ts", // панель лида у чата «WhatsApp» (11.12.2026)
    "inbox-notes-source.ts", // заметки по лиду в ленте чата (26.12.2026)
    "inbox-quick-replies-source.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "inbox-source.ts",
    "knowledge-library-source.ts", // #906 (20.09.2026)
    "knowledge-source.ts",
    "lead-cabinet-source.ts",
    "lead-channel-source.ts", // «Маркетинг» М1 (06.10.2026)
    "lead-contact-source.ts", // телефон и направление лида после создания (439, 11.12.2026): RPC сотрудника от его имени
    "lead-photos-source.ts", // фото лидов на карточках воронки (29.12.2026)
    "lead-sale-conditions-source.ts",
    "lead-timeline-source.ts", // чат «WhatsApp» и командный чат (11.12.2026)
    "manual-lead-source.ts",
    "marketing-source.ts", // «Маркетинг» М1 (06.10.2026)
    "month-received-source.ts", // «Отчёты → Главное»: «Получено за месяц» (445, 14.12.2026): RPC сотрудника от его имени
    "onec-export-source.ts", // выгрузка в 1С (31.12.2026)
    "parent-phone-lookalikes-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "pending-receipts-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    // operations-source.ts retired by #1067 (26.09.2026): see the file
    // inventory above.
    "person-contact-source.ts", // «Изменить»: имя и контакты лида и студента (457, 23.12.2026)
    "phone-source.ts", // телефон сотрудника (29.12.2026)
    "pipeline-source.ts",
    "portal-source.ts",
    "portal-usage-source.ts", // 410 (08.12.2026)
    "profile-activity-source.ts",
    "profile-source.ts",
    "quick-replies-editor-source.ts", // экран «Быстрые ответы» (461, 26.12.2026)
    "quick-reply-packages-source.ts", // 506 (29.12.2026)
    "report-links-source.ts", // «Отчёты Looker Studio» (323, 27.10.2026): platform.organization_report_link_v1 / _save_v1, session
    "requests-queue-source.ts",
    "requests-source.ts",
    // requests-view.ts is excluded here on purpose: it does not end in
    // "-source.ts" (see the filter above), same as university-view.ts.
    // Its earlier presence in this list (#1084/#1092) was a copy-paste bug —
    // it never matched the filtered `adapterFiles` and always failed this
    // assertion regardless of any inventory drift.
    "sales-dynamics-source.ts", // #1067 (26.09.2026)
    "sales-evo-rate-source.ts", // «Курс EVO» отчёта продаж (427, 11.12.2026): platform.staff_sales_fx_rates_v1, session
    "sales-handoff-source.ts",
    "sales-numbers-source.ts",
    "sales-register-source.ts",
    "sales-unsorted-source.ts", // «Неразобранное» в воронке продаж (26.12.2026)
    "settings-source.ts",
    "staff-notification-source.ts",
    "staff-own-directions-source.ts", // свои направления сотрудника (393, 04.12.2026): RPC сотрудника от его имени
    "staff-task-source.ts",
    "staff-workspace-source.ts",
    "student-application-source.ts",
    "student-assessment-source.ts",
    "student-debts-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "student-receipts-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "students-coverage-source.ts", // #1050 (24.09.2026)
    "students-queue-source.ts",
    "team-chat-source.ts",
    "telephony-dial-source.ts", // «Позвонить» T7 (17.10.2026)
    "telephony-lead-calls-source.ts", // звонки в «Ленте» лида T5 (17.10.2026)
    "telephony-report-source.ts", // блок «Звонки» T10 (17.10.2026)
    "telephony-request-calls-source.ts", // «Заявки → Звонки» (18.10.2026)
    "telephony-task-leads-source.ts", // задача «Перезвонить клиенту» (18.10.2026)
    "timeline-videos-source.ts", // «Настройки → Видео» (390, 03.12.2026)
    "today-inbox-source.ts", // «Сегодня»: все чаты без ответа (485, 28.12.2026)
    "today-sales-source.ts", // «Лиды и конверсия» (31.12.2026)
    "today-source.ts", // #1067 (26.09.2026)
    "university-form-source.ts",
    "university-geo-source.ts", // CI repair: added by later PRs (15–21.11.2026), previously unpinned
    "university-source.ts",
    "website-lead-source.ts",
    "whatsapp-contact-source.ts", // WhatsApp name and number (278, 07.10.2026)
  ]);

  const adapterSources = adapterFiles
    .map((name) => readFileSync(new URL(name, adapterDirectory), "utf8"))
    .join("\n");

  assert.doesNotMatch(adapterSources, /@\/lib\/server\/database/);
  for (const name of adapterFiles) {
    const adapter = readFileSync(new URL(name, adapterDirectory), "utf8");
    assert.deepEqual([...new Set(adapter.match(/\bevo_[a-z0-9_]+\b/g) ?? [])].sort(), [], `${name} contains unexpected legacy names`);
    assert.doesNotMatch(adapter, /\.(?:from|rpc)\s*\(\s*["'`]evo_/);
  }
  // The portal row decoders moved to src/lib/portal/portal-decoders.ts (shared with the app); the five
  // evo_action_* column names of student_portal_overview_v2 are read there and nowhere else.
  const portalDecoders = readFileSync(new URL("../portal/portal-decoders.ts", adapterDirectory), "utf8");
  assert.deepEqual([...new Set(portalDecoders.match(/\bevo_[a-z0-9_]+\b/g) ?? [])].sort(), [
    "evo_action_due_at", "evo_action_due_on", "evo_action_status", "evo_action_task_id", "evo_action_title",
  ]);
  assert.doesNotMatch(adapterSources, /better-sqlite3|drizzle-orm/i);
  // #1514 (372) moved the leads read of «Сегодня» into one RPC; the sales-leads reader now lives in the
  // Ctrl+K / duplicate-warning readers (student-search-readers.ts, not a «-source» file), still in src/lib/v3.
  const searchReaders = readFileSync(new URL("student-search-readers.ts", adapterDirectory), "utf8");
  assert.match(searchReaders, /listPlatformSalesLeads/);
  // Same legacy-name guards as for the «-source» adapters above.
  assert.deepEqual(searchReaders.match(/\bevo_[a-z0-9_]+\b/g) ?? [], [], "student-search-readers.ts contains legacy names");
  assert.doesNotMatch(searchReaders, /\.(?:from|rpc)\s*\(\s*["'`]evo_/);
  assert.doesNotMatch(searchReaders, /@\/lib\/server\/database/);
  assert.match(adapterSources, /listPlatformConversations/);
  assert.match(adapterSources, /listPlatformAdmissionsTaskQueue/);
  assert.match(adapterSources, /getPlatformCaseDocumentWorkspace/);
  assert.match(adapterSources, /getPlatformCompanyFileWorkspace/);
});

test("V3 has Supabase staff auth and no sample business-data path", () => {
  const layout = source("src/app/(staff)/layout.tsx");
  const profilePage = source("src/app/(staff)/profile/page.tsx");
  const knowledgePage = source("src/app/(staff)/knowledge/page.tsx");
  // #906 (2e72d5ad0, 20.09.2026) rebuilt "/knowledge" around the Admin
  // library and removed the FileManager-based student documents view from
  // page.tsx; #915 (1635d01ef) brought it back as KnowledgeDocuments.tsx
  // (extracted from the documents page), truncation notice included.
  const knowledgeDocuments = source("src/components/staff/knowledge/KnowledgeDocuments.tsx");

  assert.match(layout, /requirePlatformStaffActor/);
  assert.doesNotMatch(profilePage, /PROFILE_SAMPLE|\.\/sample/);
  assert.doesNotMatch(knowledgePage, /COMPANY_FILES|Требования к нострификации/);
  assert.match(
    knowledgePage,
    /requireV3PageActor\("\/knowledge"\)/,
  );
  // 08.12.2026: файлы студентов больше не читаются общим списком на 100 записей (он молча обнулял все папки);
  // они приходят при открытии папки — поведение проверяет tests/knowledge-student-folder-files.test.mjs.
  assert.match(knowledgePage, /<KnowledgeDocuments actor=\{actor\} embedded next \/>/);
  assert.doesNotMatch(knowledgeDocuments, /studentDocuments/);
  assert.equal(
    existsSync(new URL("../src/app/(staff)/profile/sample.ts", import.meta.url)),
    false,
  );
  assert.equal(
    existsSync(new URL("../scripts/v3-gate/seed.sql", import.meta.url)),
    false,
  );
});

test("V3 owns the only Sales decision, gate and handoff interface", () => {
  const pipelinePage = source("src/app/(staff)/pipeline/page.tsx");
  const pipeline = source("src/components/staff/Pipeline.tsx");
  const decision = source("src/components/staff/PipelineDecisionForm.tsx");
  const profilePage = source("src/app/(staff)/profile/page.tsx");
  const profile = source("src/components/staff/profile/Profile.tsx");
  const tabs = source("src/components/staff/profile/tabs.tsx");
  const transition = source(
    "src/components/staff/profile/ProfileSalesTransition.tsx",
  );
  const profileSource = source("src/lib/v3/profile-source.ts");

  assert.match(pipelinePage, /requireV3PageActor\("\/pipeline"\)/);
  assert.match(pipeline, /<PipelineDecisionForm/);
  assert.match(
    pipeline,
    /key=\{`\$\{lead\.workflow\.leadId\}:\$\{lead\.workflow\.workflowVersion\}`\}/,
  );
  assert.match(pipelinePage, /readPipelineWorkspace\(actor, filters\)/);
  assert.match(source("src/lib/v3/pipeline-source.ts"), /readPlatformSalesPipeline/);
  assert.match(pipelinePage, /ownerOptions=\{ownerRows\}/);
  assert.match(decision, /updatePlatformSalesWorkflowAction/);
  for (const field of [
    "lead_id",
    "expected_version",
    "request_id",
    "stage_key",
    "current_owner_membership_id",
    "clear_next_action",
    "next_action_text",
    "next_action_due_date",
    "reason",
  ]) {
    assert.match(decision, new RegExp(`name="${field}"`));
  }
  for (const testId of [
    "v3-pipeline-workflow-form",
    "v3-pipeline-decision",
    "v3-pipeline-stage",
    "v3-pipeline-next-action",
    "v3-pipeline-next-action-date",
    "v3-pipeline-reason",
    "v3-pipeline-submit",
    "v3-pipeline-workflow-status",
  ]) {
    assert.match(decision, new RegExp(`data-testid="${testId}"`));
  }

  assert.match(profilePage, /sales=\{view\.sales\}/);
  assert.match(profilePage, /actor=\{actor\}/);
  assert.match(profilePage, /requestIds=\{requestIds\}/);
  assert.match(profile, /<Overview[\s\S]*sales=\{sales\}/);
  assert.match(tabs, /<ProfileSalesTransition/);
  assert.match(profileSource, /getPlatformLeadAdmissionsGate/);
  assert.match(profileSource, /getPlatformLeadAdmissionsHandoff/);
  assert.match(transition, /mutatePlatformLeadAdmissionsGateAction/);
  assert.match(transition, /name="expected_gate_version"/);
  assert.match(transition, /data-testid="v3-sales-transition"/);
  // Unified workflow S2: the card-side «Передача в Admissions» handoff form
  // is retired; the only curator handoff trigger left is a saved Sales
  // report. LeadSaleConditions replaces it on the lead card Overview.
  assert.doesNotMatch(transition, /handoffPlatformLeadToAdmissionsAction/);
  assert.doesNotMatch(transition, /data-testid="v3-sales-handoff"/);
  assert.doesNotMatch(
    transition,
    /href=\{`\/profile\?case=\$\{caseId\}&tab=overview`\}/,
  );
  assert.doesNotMatch(transition, /href=\{`\/clients\/\$\{caseId\}`\}/);
  assert.match(profileSource, /readLeadSaleConditions/);
  assert.match(tabs, /<LeadSaleConditions/);
  assert.match(
    source("src/components/staff/profile/LeadSaleConditions.tsx"),
    /saveLeadSaleConditionsGroupAction/,
  );

  for (const path of [
    "src/app/(staff)/sales/[id]/page.tsx",
    "src/app/(staff)/sales/[id]/SalesLeadWorkspace.tsx",
    "src/app/(staff)/sales/[id]/PlatformSalesAmoCrmCommandSection.tsx",
    "src/app/(staff)/sales/[id]/conversations/[conversationId]/page.tsx",
    "src/components/platform/sales/PlatformSalesWorkflowForm.tsx",
    "src/components/platform/sales/PlatformSalesGateCard.tsx",
    "src/components/platform/sales/PlatformSalesHandoffCard.tsx",
  ]) {
    assert.equal(
      existsSync(new URL(`../${path}`, import.meta.url)),
      false,
      `${path} must be deleted after V3 replacement`,
    );
  }
});

test("V3 mutations use server-backed authorities rather than browser-only state", () => {
  const pipeline = source("src/components/staff/Pipeline.tsx");
  const calendar = source("src/components/staff/calendar/Calendar.tsx");
  const fileManager = source("src/components/staff/FileManager.tsx");
  const documents = source("src/components/staff/profile/Documents.tsx");

  assert.doesNotMatch(pipeline, /setMoved|\bmoved\b/);
  assert.doesNotMatch(calendar, /\bADDED\b|\bHIDDEN\b|local-/);
  assert.match(fileManager, /createPlatformCompanyFileFolderAction/);
  assert.match(fileManager, /createPlatformCompanyFileAction/);
  assert.match(fileManager, /\/api\/v3\/company-files\//);
  assert.match(fileManager, /status === "saved" \|\| status === "stale"/);
  assert.match(fileManager, /key=\{createFolderRequestId\}/);
  assert.match(fileManager, /key=\{`\$\{file\.id\}:\$\{file\.version/);
  assert.doesNotMatch(fileManager, /URL\.createObjectURL|setFolders|setDocs|bulk-delete/);
  assert.doesNotMatch(documents, /type="file"|URL\.createObjectURL|useState|onRemove|onRename/);
});

test("V3 custom funnel ranges retain the leading partial bucket", () => {
  const funnel = source("src/lib/v3/funnel-source.ts");

  assert.match(funnel, /Math\.ceil\(days \/ step\)/);
  assert.match(funnel, /const from = period\.from/);
  assert.doesNotMatch(funnel, /Math\.floor\(days \/ step\)/);
});

test("V3 funnel counts proven qualification for the same lead-creation cohort", () => {
  const funnel = source("src/lib/v3/funnel-source.ts");
  const wording = source("src/lib/v3/wording.ts");

  assert.match(funnel, /async function readAllProvenStageEntries/);
  assert.match(funnel, /pageSize: STAGE_ENTRY_PAGE_SIZE/);
  assert.match(funnel, /cursor = page\.nextCursor/);
  assert.match(funnel, /seenCursors\.has\(cursorKey\)/);
  assert.match(funnel, /const cohort = creationCohort\(leadRows, period\)/);
  assert.match(funnel, /!cohortLeadIds\.has\(entry\.leadId\)/);
  assert.match(funnel, /seenLeadStages\.has\(identity\)/);
  assert.match(funnel, /entry\.stageKey === "qualified"/);
  assert.match(funnel, /qualified: qualifiedLeadIds\.has\(row\.leadId\)/);
  assert.match(funnel, /FUNNEL_STEP\.qualified/);
  assert.match(funnel, /qualified\[row\.hour\] \+= 1/);
  assert.match(funnel, /qualified\[bucket\] \+= 1/);
  assert.match(wording, /qualified: "Квалифицированы"/);
  assert.doesNotMatch(funnel, /entry\.enteredAt|entry\.enteredOn/);
  assert.doesNotMatch(funnel, /row\.updatedAt/);
});

test("V3 document dates use the organization timezone", () => {
  const knowledge = source("src/lib/v3/knowledge-source.ts");

  assert.match(knowledge, /import \{ ORG_TIMEZONE \} from "@\/lib\/v3\/period"/);
  assert.match(knowledge, /timeZone: ORG_TIMEZONE/);
});

test("V3 pipeline links and document table remain keyboard-operable", () => {
  const pipeline = source("src/components/staff/Pipeline.tsx");
  const fileManager = source("src/components/staff/FileManager.tsx");

  assert.match(pipeline, /className="flex min-h-11 items-center/);
  assert.match(fileManager, /aria-label="Таблица документов"/);
  assert.match(fileManager, /tabIndex=\{0\}/);
});

test("ordinary real foundation proof runs the fail-closed V3 browser gate", () => {
  const gate = source("scripts/v3-gate/gate.mjs");
  const foundation = source("scripts/test-runners/test-postgres-v2-foundation.sh");
  const manifest = JSON.parse(source("package.json"));

  assert.match(gate, /EVO_STAFF_AUTH_ADMIN_EMAIL/);
  assert.match(gate, /EVO_STAFF_AUTH_ADMIN_PASSWORD/);
  assert.match(gate, /#staff-email/);
  assert.match(gate, /#staff-password/);
  assert.match(gate, /process\.exitCode = 1/);
  assert.doesNotMatch(gate, /EVO_DEV_GATE|#gate-identifier|#gate-secret/);
  assert.match(foundation, /v3_browser_gate/);
  assert.match(foundation, /scripts\/v3-gate\/gate\.mjs/);
  assert.equal(manifest.scripts["test:v3:gate"], "node scripts/v3-gate/gate.mjs");
});

test("V3 style proof checks served and applied current-page CSS in dev and production", () => {
  const styles = source("scripts/v3-gate/assert-styled.mjs");
  const gate = source("scripts/v3-gate/gate.mjs");
  assert.match(styles, /page\.locator\('link\[rel="stylesheet"\]\[href\]'\)/u);
  assert.match(styles, /url\.origin === origin/u);
  assert.match(styles, /url\.pathname\.startsWith\("\/_next\/static\/"\)/u);
  assert.match(styles, /fetch\(url, \{ redirect: "error" \}\)/u);
  assert.match(styles, /assert\.equal\(res\.status, 200/u);
  assert.match(styles, /"text\/css", "stylesheet response is not CSS"/u);
  assert.match(styles, /assert\.ok\(size > 0/u);
  assert.match(styles, /link\.sheet\.cssRules\.length > 0/u);
  assert.match(styles, /assert\.equal\(applied\.margin, "0px"/u);
  // Земля - по поверхности: staff CRM на тёплом сером столе #f3f1ec (staff.css, CLAUDE.md), базовый мир - #f3f3f3.
  assert.match(styles, /staff: "rgb\(243, 241, 236\)", base: "rgb\(243, 243, 243\)"/u);
  assert.match(styles, /applied\.world\.background, WORLD_BACKGROUND\[surface\]/u);
  assert.match(styles, /applied\.world\.colorScheme, "light"/u);
  assert.match(styles, /applied\.world\.accent, "#d70217"/u);
  assert.match(styles, /document\.fonts\.check\('16px "Golos Text Variable"'\)/u);
  assert.match(styles, /image\.complete && image\.naturalWidth > 0/u);
  // Рейка досок (64 px, DESIGN.md) без логотипа по контракту: гейт требует логотип везде, кроме неё, и в ней требует его отсутствия.
  assert.match(styles, /\(width >= 48rem\) and \(width < 96rem\)/u);
  assert.match(styles, /toHaveCount\(0\)/u);
  assert.doesNotMatch(styles, /bytes\s*[<>]|100_000|full sheet|base\}\/login/u);
  assert.match(gate, /await assertStyled\(page, base, \{ v3: true, surface: "staff" \}\)/u);
});
