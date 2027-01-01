# Подготовка к CSCA: контракт RPC и контента (миграции 285, 286)

Статус: S5.1 ядро, 16.10.2026. Источник решений: план
`docs/archive/plans/2026-10-16-student-app-v2-plan.md` §9 и запись `docs/PLAN_CHANGES.md`
«2026-10-16 · Подготовка к CSCA, S5.1 ядро». SQL:
`supabase/migrations/285_platform_csca_learning_engine.sql` (движок),
`supabase/migrations/286_platform_csca_math_part1.sql` (контент, генерируется из
`docs/design/portal/content/csca`). Веб (`/portal/csca/*`) и iPhone читают одни и
те же RPC и получают один и тот же JSON; этот документ обязателен для обоих
отрисовщиков.

## 1. Общие правила

- Все RPC в схеме `platform`: `client.schema("platform").rpc(name, args)` на вебе,
  `.schema("platform").rpc(...)` в supabase-swift. Вызывать может только вошедший
  ученик с `portal.read.self` (тот же guard, что у «Английского», без привязки к
  делу). Сотрудники (Admin, Sales, Curator), чужой ученик, `anon` и
  `service_role` получают `42501`, в том числе при неверных аргументах: актор
  проверяется раньше трека, сессии и остальных аргументов. Исключение:
  `staff_learning_item_reports_v1` только для Admin.
- Трек `p_track` для CSCA: `csca-math`, `csca-physics`, `csca-chemistry`.
  Неизвестный трек: `22023`. Трек без опубликованного контента отдаёт пустые
  списки, а не ошибку.
- Ученик видит только открытые предметы (миграция 543, таблица
  `platform_private.learning_track_releases`; сейчас одна математика). У
  закрытого предмета списки главной, модулей, тем и повторения пустые, а
  урок (`learning_lesson_v1` и `v2`), тест, их запись по id, выбор даты
  экзамена и сообщение об ошибке отвечают `42501`. Если открытый предмет
  снова закрыть, ничего из уроков и тестов прочитать или записать нельзя, но
  свои прежние результаты ученика остаются в его счётчиках (пройденные
  тесты, серия дней, число заданий в повторении). Сбой чтения списка открытых
  предметов не считается закрытым предметом: экраны физики и химии на сайте
  показывают «не удалось загрузить», а не 404; главная показывает математику.
- Все ответы JSON-объекты, ключи в camelCase. Поля метаданных контента
  (`metadata`, блоки теории) приходят в snake_case, как в источнике.
- Время: все `…At` в ISO 8601 с часовым поясом, все `…On` и `today` это даты
  Бишкека (UTC+6). Серия дней и сроки повторения считаются по Бишкеку.
  Клиент показывает дату и время `…At` тоже по Бишкеку (тест, сданный в 00:30
  по Бишкеку, датирован этим днём, а не вчерашним днём UTC), `…On` как есть.
- Записи идемпотентны по `p_request_id` (UUID, новый на каждое действие
  пользователя, тот же при повторе после сетевой ошибки). Повтор с тем же
  `p_request_id` и теми же аргументами возвращает ту же квитанцию; с другими
  аргументами `22023`. Ответы теста на повтор несут свежий `serverNow`
  (§7.1, §7.3).
- Прогресс, попытки и ответы видит только сам ученик; в журнал действий CRM
  ничего не пишется.
- Совместимость (сборка iPhone живёт месяцами, веб выходит вместе с
  сервером): неизвестный вид `nextStep` клиент читает как `null`, тест
  неизвестного `kind` в списках `tests` пропускает, неизвестный блок теории
  пропускает (§13). Новые значения остальных закрытых наборов (`state`,
  `lessonKind`, `completion`, `status`) и новые ключи проекции задания
  приходят только с новой версией RPC (`…_v2`).
- Итог теста в интерфейсе называется «оценка EVO по нашим заданиям». Никогда
  не «балл CSCA», не шкала 0..100, не перцентиль, не «проходной балл», не
  пороги вида «80+». Никаких обещаний по конкретной сессии.

### 1.1. Ошибки

| SQLSTATE (`error.code`) | `error.message` | Когда | Что делает клиент |
|---|---|---|---|
| `42501` | `Learning is unavailable` | не ученик, нет доступа, чужая попытка, задание не из своего банка повторения | экран «Нет доступа», без повторов |
| `22023` | `Invalid learning track` / `Invalid learning request` / `Invalid item answer` / `Invalid learning test state` / `Invalid learning report` | неверные аргументы | баг клиента, не показывать пользователю как его ошибку |
| `22023` | `Learning request was already used` | тот же `p_request_id` с другими аргументами | новый `p_request_id` |
| `22023` | `Learning exercise is already answered` | второй ответ на упражнение урока (ответ финален) | перечитать урок |
| `22023` | `learning_test_deadline_passed` | сохранение теста позже `deadlineAt + 15 с` | вызвать `complete_learning_test_v1` или перечитать попытку |
| `22023` | `learning_test_completed` | сохранение уже завершённого теста | перечитать попытку, показать итог |
| `22023` | `learning_test_early_finish_forbidden` | завершение пробного теста до срока | не показывать кнопку «Завершить» у `mock` |
| `22023` | `learning_review_not_due` | ответ на задание повторения, срок которого не наступил | перечитать `learning_review_v2` |
| `22023` | `learning_report_limit` | больше 20 сообщений об ошибке за сутки | «Попробуйте завтра» |
| `22023` | `Invalid learning session` | неизвестная или уже закончившаяся сессия в `set_learning_target_session_v1` | перечитать главную: там только будущие сессии |
| `40001` | `Learning attempt changed` | `p_expected_revision` устарел | перечитать и повторить |

## 2. Список RPC

| RPC | Аргументы | Пишет | Что отдаёт |
|---|---|---|---|
| `learning_track_home_v1` | `p_track` | завершает просроченные тесты | главная трека, §3 |
| `learning_csca_tracks_v1` | нет | нет | `{"tracks": [...]}`: открытые предметы с опубликованным модулем (514) |
| `learning_modules_v2` | `p_track` (`english` или CSCA) | нет | карта модулей трека, §4 |
| `learning_lesson_v2` | `p_lesson_id` | нет | урок с блоками, упражнениями и рисунками, §5 |
| `start_learning_lesson_v1`, `save_learning_answer_v1`, `complete_learning_lesson_v1` | как в 198 | да | запись урока и практики, §6 |
| `start_learning_test_v1` | `p_form_id`, `p_request_id` | да | попытка теста, §7 |
| `learning_test_attempt_v1` | `p_attempt_id` | завершает просроченные тесты | попытка теста, §7 |
| `save_learning_test_v1` | `p_attempt_id`, `p_expected_revision`, `p_answers`, `p_flags`, `p_item_seconds`, `p_request_id` | да | квитанция сохранения, §7.3 |
| `complete_learning_test_v1` | `p_attempt_id`, `p_expected_revision`, `p_request_id` | да | попытка с итогом и разбором, §7.4 |
| `learning_review_v2` | `p_track` | завершает просроченные тесты | задания к повторению сегодня, §8 |
| `record_learning_review_v1` | `p_track`, `p_item_key`, `p_answer`, `p_request_id` | да | вердикт, разбор, новый ящик, §8 |
| `learning_track_progress_v1` | `p_track` | завершает просроченные тесты | прогресс, §9 |
| `report_learning_item_v1` | `p_track`, `p_item_key`, `p_message`, `p_request_id` | да | квитанция, §10 |
| `staff_learning_item_reports_v1` | `p_track`, `p_limit` (1..200, по умолчанию 100) | нет | сообщения для Admin без автора, §10 |
| `set_learning_target_session_v1` | `p_track`, `p_session_key` (или `null`) | да | выбранная сессия, §11 |

Все функции, которые пишут или завершают просроченные тесты, VOLATILE:
supabase-js и supabase-swift вызывают их через POST (поведение `rpc()` по
умолчанию). Прежние RPC обучения (`learning_modules_v1`, `learning_lesson_v1`,
`learning_review_v1`, `learning_review_check_v1`) не меняют форму ответа;
`learning_modules_v1` отдаёт только английский, поэтому старые сборки iPhone
CSCA не видят.

## 3. `learning_track_home_v1(p_track)`

Один вызов на экран «Подготовка к CSCA». Сначала сервер завершает просроченные
тесты ученика (§7.5).

```jsonc
{
  "track": "csca-math",
  "serverNow": "2026-10-16T10:36:49.712211+00:00",
  "today": "2026-10-16",
  "modules": [{
    "moduleId": "a7bd0cdc-929a-50b1-8cdc-ed3374d8c730",
    "moduleKey": "csca-math",
    "version": "1.0.0",
    "metadata": {
      "title_ru": "Математика", "title_ky": "Математика",
      "level_note_ru": "Задания на английском, как на экзамене. …", "level_note_ky": "…",
      "syllabus_edition": "2025",
      "syllabus_url": "https://csca.cn/about/testprep",
      "sections": [{
        "section": 1, "title_ru": "Множества и неравенства", "title_ky": "…", "title_en": "Sets and Inequalities",
        "mock_items_estimate": 7,
        "points": [{ "point": "1.1", "label_ru": "…", "label_ky": "…", "label_en": "Sets" }]
      }]
    }
  }],
  "topics": [{
    "moduleId": "a7bd0cdc-…", "topicKey": "m2-exp-log", "orderIndex": 10,
    "metadata": {
      "title_ru": "Показательная и логарифмическая функции", "title_ky": "…", "title_en": "…",
      "section": 2, "syllabus_point": "2.2", "syllabus_fit": "explicit",
      "mock_items_estimate": 3, "likely_gap": false, "prerequisites": ["m2-func-basics"], "lessons_planned": 2
    },
    "state": "shaky",            // not_started | few_data | gap | shaky | confident (§12)
    "windowAnswers": 4, "windowCorrect": 3,
    "lessonCompleted": true,      // пройден хотя бы один урок темы (kind = lesson)
    "hasLessons": true            // в текущем выпуске у темы есть уроки
  }],
  "lessons": [{
    "moduleId": "a7bd0cdc-…", "lessonId": "6a568c67-44e7-56dd-8ba5-c1b77305daba",
    "lessonKey": "csca-math-m2-exp-log-l1", "orderIndex": 1,
    "metadata": {
      "title_ru": "…", "title_ky": "…", "title_en": "Exponential and logarithmic functions",
      "goal_ru": "…", "goal_ky": "…", "topic_key": "m2-exp-log",
      "kind": "lesson",           // lesson | practice
      "est_minutes": 15, "syllabus_point": "2.2"
    },
    "exercisesTotal": 4,
    "completed": false,           // по ключу урока: новый выпуск не обнуляет
    "draftAttemptId": null,
    "lastResult": null            // result_snapshot урока 198: exercisesTotal, correctCount, correctShare, …
  }],
  "tests": [{
    "moduleId": "a7bd0cdc-…", "formId": "1d2696aa-39b5-5b89-8f3e-e645a1b61dc2",
    "formKey": "csca-math-diagnostic-1",
    "kind": "diagnostic",          // diagnostic | mock (сначала diagnostic)
    "metadata": { "title_ru": "Диагностика", "title_ky": "Диагностика", "intro_ru": "3 задания, 4 минуты. …", "intro_ky": "…" },
    "durationSeconds": 240, "allowEarlyFinish": true, "itemsTotal": 3,
    "draft": null,                 // или { attemptId, revision, startedAt, deadlineAt, answeredCount }
    "lastResult": {                // последняя завершённая попытка этой формы (по form_key) или null
      "attemptId": "3220b018-…", "completedAt": "2026-10-16T10:36:49.73102+00:00",
      "completion": "submitted", "itemsTotal": 3, "answeredCount": 2, "correctCount": 1, "correctShare": 0.3333
    }
  }],
  "review": { "dueCount": 0, "activeCount": 2, "nextDueOn": "2026-10-17" },
  "sessions": [{                   // официальный календарь, только сессии, которые ещё не закончились
    "sessionKey": "2026-12", "examFrom": "2026-12-19", "examTo": "2026-12-20",
    "registrationOpensAt": null, "registrationClosesAt": null,   // null: csca.cn окно ещё не опубликовал
    "sourceUrl": "https://csca.cn/home", "verifiedOn": "2026-10-21"
  }],
  "targetSessionKey": "2026-12",   // или null
  "nextStep": { "kind": "lesson", "lessonId": "22f0395c-…", "lessonKey": "csca-math-m2-exp-log-p1",
    "lessonKind": "practice", "topicKey": "m2-exp-log", "topicState": "gap" }
}
```

`nextStep` один из: `{"kind": "test", "formId", "formKey"}` (диагностика ещё
не пройдена), `{"kind": "lesson", …}` (как выше), `{"kind": "review"}` (есть
задания к повторению), `null`. Правило выбора в §12.

Окно регистрации показывается как факт с датой проверки и ссылкой на
`sourceUrl`; приложение не напоминает о конкретной сессии и ничего не обещает.

## 4. `learning_modules_v2(p_track)`

Форма `learning_modules_v1` плюс поле `track` у ответа и у каждого модуля:
`{"track", "modules": [{"moduleId", "moduleKey", "version", "track", "metadata",
"lessonsTotal", "lessonsCompleted", "lessons": [{"lessonId", "lessonKey",
"orderIndex", "metadata", "exercisesTotal", "completed", "draftAttemptId",
"lastResult"}]}]}`. `p_track` принимает и `english`.

## 5. `learning_lesson_v2(p_lesson_id)`

```jsonc
{
  "module": { "moduleId": "a7bd0cdc-…", "moduleKey": "csca-math", "version": "1.0.0", "track": "csca-math", "metadata": { … } },
  "topic": { "topicKey": "m2-exp-log", "orderIndex": 10, "metadata": { … } },   // null у английского
  "lesson": {
    "lessonId": "6a568c67-…", "lessonKey": "csca-math-m2-exp-log-l1", "orderIndex": 1,
    "metadata": { "kind": "lesson", … },
    "theory": [ { "kind": "idea", "ru": "…", "ky": "…" }, … ],   // блоки §13; у practice пусто
    "exercises": [{
      "exerciseId": "7b0e4dda-5cdb-5a7f-870c-74e3f9655d33",
      "exerciseKey": "csca-math-exp-log-001",
      "orderIndex": 1,
      "type": "item",
      "itemKey": "csca-math-exp-log-001",
      "topicKey": "m2-exp-log", "syllabusPoint": "2.2",
      "difficulty": 1,              // 1..3
      "estSeconds": 45,
      "figureKey": "item-exp-graph", // только если у задания есть рисунок
      "stemEn": "Find the value of $\\log_2 8 + \\log_2 4$.",
      "options": [ { "id": "a", "label": "$6$" }, { "id": "b", "label": "$5$" }, { "id": "c", "label": "$\\log_2 12$" }, { "id": "d", "label": "$32$" } ]
    }]
  },
  "figures": {                       // только рисунки этого урока и его заданий
    "exp-base": { "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" …</svg>", "viewBox": "0 0 400 300",
      "altRu": "…", "altKy": "…", "altEn": "…", "sha256": "8758f1ad…" }
  },
  "draft": null,                     // learning_attempt_payload 198 или null
  "latestCompleted": null
}
```

Ключ ответа, разборы и решение до ответа не приходят никогда. Набор ключей
проекции задания закрытый (выше); новый ключ появится только с новой версией
RPC.

## 6. Урок и практика: запись через RPC 198

Без изменений формы: `start_learning_lesson_v1(p_lesson_id, p_request_id)`,
`save_learning_answer_v1(p_attempt_id, p_expected_revision, p_exercise_id,
p_answer, p_request_id)`, `complete_learning_lesson_v1(p_attempt_id,
p_expected_revision, p_request_id)`. Для упражнения `item` ответ ровно
`{"selected": "a"}` (`a`..`d`). Ответ финален: показать вердикт и разбор сразу.

```jsonc
// save_learning_answer_v1 для item
{
  "attemptId": "b9818834-…", "revision": 2, "exerciseId": "7b0e4dda-…",
  "correct": false, "verdict": { "correct": false },
  "explain": {
    "correctOptionId": "b",
    "options": [ { "id": "a", "explainRu": "Неверно: …", "explainKy": "Туура эмес: …" }, … ],  // все 4 варианта
    "solutionRu": ["$2^3 = 8$, значит $\\log_2 8 = 3$.", …],
    "solutionKy": ["…", …],                                   // столько же шагов, сколько RU
    "terms": [ { "en": "logarithm", "ru": "логарифм", "ky": "логарифм" }, … ]
  },
  "answeredCount": 1, "exercisesTotal": 4
}
```

Каждый ответ на задание CSCA попадает в журнал ответов; неверный кладёт задание
в банк повторения (ящик 1, срок завтра по Бишкеку). «Урок пройден» = отвечено
каждое упражнение (правило 198).

Разбор показывается по шагам: «Следующий шаг» открывает следующую строку
`solutionRu`/`solutionKy`, «Показать решение» открывает всё сразу.

## 7. Тест на время

### 7.1. Старт и чтение

`start_learning_test_v1(p_form_id, p_request_id)` создаёт черновик или
возвращает уже открытый для этой формы. Если черновик этой формы истёк
(`deadlineAt + 15 с` прошло) и этот же вызов его завершил, старт возвращает
эту завершённую попытку (`status = "completed"`, итог и разбор), а не новую:
«Продолжить тест» после срока показывает итог, а не новый тест с полным
временем. Следующий старт откроет новую попытку. `learning_test_attempt_v1(p_attempt_id)`
отдаёт ту же форму ответа. Повтор старта с тем же `p_request_id` возвращает
ту же попытку со свежим `serverNow`. Веб по кнопке «Продолжить тест» сначала
читает известный черновик (`tests[].draft.attemptId`) через
`learning_test_attempt_v1`: так итог виден, даже если черновик уже завершило
другое чтение (другая вкладка или устройство).

```jsonc
{
  "attemptId": "3220b018-35f1-4940-8c37-b4a7042665b9",
  "formId": "1d2696aa-…", "formKey": "csca-math-diagnostic-1",
  "kind": "diagnostic", "track": "csca-math",
  "metadata": { "title_ru": "Диагностика", "title_ky": "…", "intro_ru": "…", "intro_ky": "…" },
  "durationSeconds": 240, "allowEarlyFinish": true, "graceSeconds": 15,
  "status": "draft",                 // draft | completed
  "revision": 1,
  "startedAt": "2026-10-16T10:36:49.71152+00:00",
  "deadlineAt": "2026-10-16T10:40:49.71152+00:00",
  "serverNow": "2026-10-16T10:36:49.712211+00:00",
  "itemsTotal": 3, "answeredCount": 0,
  "answers": {},                     // { itemKey: "a".."d" }
  "flags": [],                       // [itemKey] «Вернуться позже»
  "itemSeconds": {},                 // { itemKey: секунды }, подсказка темпа
  "items": [ /* проекции заданий, как в §5, без exerciseId/exerciseKey/orderIndex/type, в порядке формы */ ],
  "figures": {},                     // рисунки заданий формы, как в §5
  "completion": null, "completedAt": null,
  "result": null,                    // после завершения §7.4
  "review": null                     // после завершения §7.4
}
```

### 7.2. Часы

Клиент считает поправку `offset = serverNow - времяКлиентаПриПолученииОтвета` и
показывает «Осталось mm:ss» до `deadlineAt` по своим часам с этой поправкой.
Срок держит сервер: клиентский таймер только отображение. Время клиента
монотонное (веб `performance.now()`, iPhone `ContinuousClock`), момент
получения берётся после ответа, поэтому каждая оценка серверного времени
отстаёт от сервера на дорогу ответа. Ответ на старт и чтение попытки ставит
отсчёт по своему `serverNow`; по квитанции сохранения отсчёт назад не
переводится: из двух оценок остаётся более поздняя (оба клиента). Повтор
`save_learning_test_v1` с тем же `p_request_id` возвращает сохранённую
квитанцию со свежим `serverNow`, так что и старый клиент не откатит отсчёт.

### 7.3. `save_learning_test_v1`

Заменяет состояние целиком: `p_answers` (объект `{itemKey: "a".."d"}`, только
задания формы), `p_flags` (массив ключей без повторов), `p_item_seconds`
(`{itemKey: 0..3600}`), не больше 32 КБ вместе. Принимается до
`deadlineAt + 15 с`. Сохранять через 1,5 с после выбора варианта или
флажка (не чаще раза в 2 с), при переходе между заданиями не чаще раза в
2 с и при уходе в фон; запросы последовательно, с актуальной `revision`.
Пока есть несохранённое, статус «Сохраняем…», а не «Ответы сохраняются
сами»; уход со страницы с несохранённым останавливает предупреждение
браузера. (Изменено 17.10.2026, critique F3: прежняя пачка раз в 10 с
теряла ответ, выбранный перед перезагрузкой. iPhone следует тому же
правилу, когда его экран теста догонит контракт.) Повтор после сетевой ошибки несёт состояние первой
отправки; когда он дошёл, текущее состояние сразу уходит новым запросом, в
том числе перед завершением теста и перед выходом из него. Время на задании
(`p_item_seconds`) тоже состояние: при завершении, при уходе страницы в фон
и при уходе по ссылке кабинета оно сохраняется, даже если ответы и флажки
не менялись (при закрытии вкладки браузер обрывает запрос). Это веб; iPhone
пока отправляет время на задании только вместе с ближайшим сохранением
ответов или флажков (открытый пункт PR #1210).

```json
{
  "attemptId": "3220b018-…", "status": "draft", "revision": 2, "answeredCount": 2,
  "savedAt": "2026-10-16T10:36:49.721995+00:00",
  "deadlineAt": "2026-10-16T10:40:49.71152+00:00",
  "serverNow": "2026-10-16T10:36:49.721995+00:00"
}
```

Ответ ничего не говорит о правильности. `40001` при устаревшей `revision`,
`learning_test_deadline_passed` после срока.

### 7.4. `complete_learning_test_v1`

- Диагностика (`allowEarlyFinish = true`) завершается в любой момент:
  `completion = "submitted"`; после `deadlineAt` будет `"timeout"`.
- Пробный тест (`kind = "mock"`, `allowEarlyFinish = false`) до `deadlineAt`
  отвечает `learning_test_early_finish_forbidden`. Кнопки «Завершить» у него
  нет; когда время вышло, клиент сам вызывает завершение, `completion =
  "timeout"`.
- До `deadlineAt + 15 с` нужна актуальная `p_expected_revision`, позже
  оценивается то, что сохранено.
- Перед завершением клиент досылает несохранённое (§7.3). Пока сервер ещё
  принимает сохранения, попытка не завершается без ответов, которые не ушли
  из-за сети: досрочное завершение возвращает к заданиям с сообщением «Нет
  связи: последние ответы ещё не отправлены…» (веб) или экраном «Отправить
  ответы ещё раз» (iPhone); по сроку веб сам повторяет отправку до
  `deadlineAt + 15 с`, iPhone показывает «Отправить ответы ещё раз». После
  запаса завершение идёт по сохранённому.
- Завершение идемпотентно: повтор и новый запрос на завершённую попытку
  отдают тот же итог.

После завершения в ответе появляются `result` и `review`:

```jsonc
"result": {
  "itemsTotal": 3, "answeredCount": 2, "correctCount": 1, "unansweredCount": 1, "correctShare": 0.3333,
  "byTopic": [ { "topicKey": "m2-exp-log", "total": 1, "answered": 1, "correct": 0 }, … ],
  "bySection": [ { "section": 2, "total": 2, "answered": 2, "correct": 1 }, … ],
  "pace": { "answeredWithTime": 2, "avgSeconds": 52, "budgetSeconds": 75 },
  "perItem": { "csca-math-exp-log-007": { "selected": "a", "correct": false }, "csca-math-line-circle-007": { "selected": null, "correct": false } },
  "wrongItemKeys": ["csca-math-exp-log-007"],
  "unansweredItemKeys": ["csca-math-line-circle-007"],
  "completion": "submitted",
  "completedAt": "2026-10-16T10:36:49.73102+00:00"
},
"review": [{
  "itemKey": "csca-math-exp-log-007", "selected": "a", "correct": false, "seconds": 41, "flagged": false,
  "explain": { "correctOptionId": "d", "options": [ … ], "solutionRu": [ … ], "solutionKy": [ … ], "terms": [ … ] }
}]
```

Подпись итога: «Это оценка EVO по нашим заданиям, а не балл CSCA» (KY: «Бул
биздин тапшырмалар боюнча EVO берген баа, CSCA баллы эмес»). Темп сравнивается
с 75 с на задание. Неверные ответы уходят в банк повторения; неотвеченные нет.

### 7.5. Автозавершение

Черновик, у которого прошло `deadlineAt + 15 с`, сервер завершает сам при
первом чтении (`learning_track_home_v1`, `learning_test_attempt_v1`,
`learning_track_progress_v1`, `learning_review_v2`, `start_learning_test_v1`): `completion =
"timeout"`, оценивается сохранённое до срока. Крона нет. Если ученик ушёл и
вернулся, главная покажет итог в `lastResult`, а не черновик.

## 8. Повторение с интервалами

`learning_review_v2(p_track)`: сначала завершает просроченные тесты ученика
(§7.5), чтобы неверные ответы брошенного теста сразу были в «Ошибках», затем
отдаёт до 20 заданий своего банка со сроком сегодня или раньше.

```jsonc
{
  "track": "csca-math", "today": "2026-10-16",
  "items": [{ "itemKey": "csca-math-exp-log-001", "box": 1, "dueOn": "2026-10-16", "lapses": 0,
    "item": { /* проекция задания, §5 */ } }],
  "figures": {},
  "dueCount": 1, "activeCount": 2, "nextDueOn": "2026-10-17"
}
```

`record_learning_review_v1(p_track, p_item_key, p_answer, p_request_id)`,
`p_answer = {"selected": "a"}`. Только задание своего банка (иначе `42501`) со
сроком не позже сегодня (иначе `learning_review_not_due`).

```json
{
  "itemKey": "csca-math-exp-log-001", "correct": true, "verdict": { "correct": true },
  "explain": { "correctOptionId": "b", "options": [], "solutionRu": [], "solutionKy": [], "terms": [] },
  "box": 2, "dueOn": "2026-10-19", "retired": false, "lapses": 0
}
```

Ящики: 1 → 1 день, 2 → 3 дня, 3 → 7 дней, 4 → 14 дней. Верно: ящик + 1 со
сроком по новому ящику; верно в ящике 4: задание выбывает (`retired = true`,
`dueOn = null`). Неверно: ящик 1 на завтра, `lapses + 1`.

## 9. `learning_track_progress_v1(p_track)`

```jsonc
{
  "track": "csca-math", "today": "2026-10-16",
  "coverage": { "topicsTotal": 28, "topicsWithCompletedLesson": 1 },
  "topics": [ { "topicKey": "m1-sets", "orderIndex": 1, "section": 1, "state": "not_started",
    "windowAnswers": 0, "windowCorrect": 0, "answersTotal": 0, "correctTotal": 0, "lessonCompleted": false } ],
  "tests": [ { "attemptId": "…", "formKey": "csca-math-diagnostic-1", "kind": "diagnostic", "completion": "submitted",
    "completedAt": "…", "itemsTotal": 3, "answeredCount": 2, "correctCount": 1, "correctShare": 0.3333, "avgSeconds": 52 } ],
  "pace": { "answeredWithTime": 2, "avgSeconds": 52, "budgetSeconds": 75 },
  "streak": { "current": 1, "best": 1, "lastActiveOn": "2026-10-16", "timeZone": "Asia/Bishkek" },
  "review": { "dueCount": 0, "activeCount": 2, "retiredCount": 0 }
}
```

`tests` до 20 последних, новые первыми. Серия: дни подряд по Бишкеку хотя бы с
одним завершённым уроком, тестом или ответом в повторении; серия жива, если
последний такой день сегодня или вчера.

## 10. «Сообщить об ошибке»

`report_learning_item_v1(p_track, p_item_key, p_message, p_request_id)`: текст
1..500 символов после обрезки пробелов, без управляющих символов (перевод
строки можно), не больше 20 сообщений за сутки. Ответ:
`{"reportId", "itemKey", "createdAt"}`.

`staff_learning_item_reports_v1(p_track, p_limit)` (только Admin):
`{"track", "reports": [{"reportId", "track", "itemKey", "topicKey",
"moduleVersion", "stemEn", "message", "createdAt"}]}`. Автора нет ни в одном
поле.

## 11. Целевая сессия

`set_learning_target_session_v1(p_track, p_session_key)`: `p_session_key` из
`sessions[].sessionKey` или `null` (сбросить). Принимается только сессия,
которая ещё не закончилась (`examTo` не раньше сегодняшней даты Бишкека, как
список `sessions` главной); неизвестная или прошедшая: `22023 Invalid learning
session`. Ответ `{"track", "targetSessionKey", "updatedAt"}`; главная отдаёт
его в `targetSessionKey`. Обратный отсчёт и три этапа (основа, слабые места и
задания на время, полные пробные тесты) считает клиент от `examFrom`. Время
закрытия регистрации показывается по Бишкеку с подписью пояса («до 21
октября, 21:59 (время Бишкека)»); csca.cn публикует его по Пекину. У
открытого окна (17.10.2026, critique F2) рядом мягкий срок «закрывается
через N дней» при N ≤ 60 (N по датам Бишкека, «закрывается сегодня» в
последний день) и ссылка «Регистрация на csca.cn»; окно, которое ещё не
открылось, пишется «Регистрация откроется …», закрывшееся «Регистрация
закрыта …». Кнопка выбора называется «Готовлюсь к этой».

Календарь сессий живёт в `platform_private.csca_exam_sessions`, строки
неизменяемы: поправка или новая сверка есть новая строка того же `session_key`,
главная и выбор сессии читают последнюю по `published_at`. Строки сеет 286,
сверка 21.10.2026 (миграция `313_platform_csca_sessions_refresh`, имя по
суффиксу) добавила шесть строк с датой проверки и адресом главной страницы
csca.cn; даты и окно сессии 14 и 15 ноября не изменились, у остальных пяти
окно `null`: csca.cn показывает «регистрация не началась». Сверка 31.12.2026
(миграция 513, тот же суффикс) записала окно сессии 23 и 24 января: 30.12.2026
15:00 - 06.01.2027 23:59 по Пекину (до 21:59 по Бишкеку); у марта, апреля и июня
окна ещё нет. Файл
`docs/design/portal/content/csca/sessions.json` всегда хранит ТЕКУЩИЙ календарь,
его сверяет `scripts/portal/test-csca-content-seed.mjs` с последними строками
миграций; как обновлять, см. `docs/design/portal/content/csca/README.md`. Сессия
исчезает из `sessions` главной, когда её последний день экзамена прошёл по
Бишкеку; выбранная ранее прошедшая сессия остаётся в `targetSessionKey`, но
экран и iPhone её не подсвечивают и обратный отсчёт не рисуют (ошибки нет).

## 12. Состояние темы и «Следующий шаг»

Окно: последние 6 проверенных ответов по теме из урока, практики, теста и
повторения.

| `state` | RU | KY | Условие |
|---|---|---|---|
| `not_started` | «Не начато» | «Башталган жок» | ответов нет и урок темы не открывали |
| `few_data` | «Мало данных» | «Маалымат аз» | меньше 3 ответов |
| `gap` | «Пробел» | «Боштук» | верных меньше 50 % |
| `shaky` | «Шатко» | «Туруксуз» | верных от 50 до 79 % |
| `confident` | «Уверенно» | «Ишенимдүү» | верных от 80 % |

«Следующий шаг»: 1) диагностика, пока ни одна не завершена; 2) тема `gap`,
`few_data` или `not_started`, у которой есть уроки и пройдены предпосылки
(предпосылка без уроков или со статусом `shaky`/`confident` не мешает), с
наибольшим `mock_items_estimate`, при равенстве меньший `orderIndex`; внутри
темы первый непройденный урок, затем непройденная практика, затем практика
заново; 3) первая тема `shaky`; 4) `review`, если есть задания на сегодня.

### 12а. Главный шаг «Продолжить» и путь (31.12.2026)

Сервер выше не меняется: клиент (веб и приложение, общая модель
`src/lib/portal/csca-path.ts`) берёт из одного ответа `learning_track_home_v1`,
что показать одной кнопкой:

1. незаконченный тест на время (идут часы); 2) начатый урок или практика
(черновик); 3) `nextStep` сервера; 4) пробный тест, если его ещё не
проходили; 5) «всё пройдено» без кнопки, с переходом к ошибкам. Шаг, которого
нет в списках ответа, пропускается. Кнопка «Начать», пока у ученика нет ни
ответов, ни уроков, ни тестов, ни банка ошибок, иначе «Продолжить»; у
идущего теста «Продолжить тест». У первой диагностики есть тихая ссылка
«Сразу к первому уроку».

Путь под кнопкой: диагностика, модули программы по порядку, пробный тест;
отметки «пройдено», «Вы здесь», «впереди», открыт модуль текущего урока.
Прогресс и ключи содержимого от этого не меняются.

## 13. Блоки теории

Каждый блок объект с `kind`; набор ключей закрытый. Тексты `ru`/`ky`
объясняют, `*_en` и `stem_en` на английском, как на экзамене.

| `kind` | Поля | Отрисовка |
|---|---|---|
| `idea` | `ru`, `ky` | абзац; английский термин в скобках |
| `formula` | `tex[]` (1..6), `note_ru`, `note_ky` | каждая строка `tex` отдельной формулой (display), затем пояснение |
| `figure` | `figure_key`, `caption_ru`, `caption_ky` | рисунок из `figures[figure_key]` рядом с идеей, подпись |
| `table` | `caption_ru`, `caption_ky`, `header[]` (2..6), `rows[][]` (1..20, ширина как у `header`) | ячейка `{"tex"}` формула, `{"ru","ky"}` текст |
| `example` | `title_ru`, `title_ky`, `stem_en`, `steps[{ru, ky}]`, `answer_ru`, `answer_ky` | разбор по шагам: «Следующий шаг», «Показать решение» |
| `pitfalls` | `items[{ru, ky}]` | список типичных ошибок |
| `tip` | `tip` (`no_calculator`), `ru`, `ky` | плашка «Без калькулятора» |
| `terms` | `terms[{en, ru, ky}]` (позже ещё `zh`, `pinyin`) | глоссарий урока |
| `interactive` | `widget`, `params`, `figure_key`, `caption_ru`, `caption_ky` | виджет из закрытого реестра (`number-line`, `graph-transform`, `unit-circle`, `secant-tangent`, `conic-sections`, `vectors`, `complex-plane`, `normal-distribution`); отрисовщик без виджета показывает `figure_key` |

Неизвестный `kind` отрисовщик пропускает молча (будущие версии), но текущий
контент таких не содержит.

## 14. Формулы: подмножество TeX

- Формулы только внутри `$…$` в любом текстовом поле и целиком в `tex[]`
  блока `formula` и ячейках `{"tex"}`. Знак `$` всегда разделитель; валюты в
  тексте нет. Число `$` в строке чётное.
- Разрешённые команды: `\frac \sqrt \log \ln \sin \cos \tan \lim \to \infty
  \in \mathbb \cdot \times \leq \geq \ne \pm \Rightarrow \Leftrightarrow \left
  \right \quad \Delta \parallel \perp \pi \alpha \beta \theta \mu \sigma
  \omega \varphi \approx \circ \ldots \cap \cup \subseteq \emptyset \notin
  \mathrm \vec \bar \lambda \rho \nu \tau \eta \gamma \varepsilon \epsilon
  \phi \Phi \Omega \Sigma \propto \angle \rightarrow`,
  экранирование `\{ \}`, символы `^ _ { } | '` и обычные цифры, латиница,
  `+ - = < > ( ) [ ] , . / !`. Пишем `\leq`, `\geq`, не `\le`, `\ge`. Нет
  `\text`, `\dfrac`, окружений `\begin`, цвета, кириллицы внутри формулы.
  Химические формулы и уравнения, а также единицы физики пишутся обычным
  Юникодом вне TeX (H₂SO₄, Fe³⁺, →, ⇌, m/s², kg·m/s).
- Генератор проверяет каждый фрагмент белым списком и разбором KaTeX
  0.19.0 (`strict: "error"`); новые команды добавляются только вместе с
  проверкой в SwiftMath.
- Веб: KaTeX (MIT), `output: "htmlAndMathml"` (экранные читалки получают
  MathML), шрифты KaTeX из пакета, без CDN, только на маршрутах
  `/portal/csca`. Встроенная формула внутри текста, `tex[]` в режиме display.
- iPhone (спайк 16.10, PR iPhone 1.1): SwiftMath 1.7.3 (MIT, точная версия);
  строка режется по `$`, каждый фрагмент SwiftMath набирает в шаблонную
  картинку, которая встаёт внутрь SwiftUI `Text` и переносится вместе с
  текстом (цвет текста, тёмная тема без отдельной отрисовки); `tex[]` по
  центру отдельными строками, широкая формула уменьшается до 75 %, дальше
  прокручивается. Размер по Dynamic Type. VoiceOver: метка из TeX простыми
  правилами (`\frac{a}{b}` «a over b», `^2` «squared», `\log_a` «log base
  a»). Фрагмент, который SwiftMath не разобрал, показывается исходным
  текстом; тест iPhone разбирает каждый фрагмент реальных ответов. Штрих
  `'` перед набором заменяется на `\prime` (глиф U+2032 шрифта уже поднят,
  после `\right)` с `\!`), как штрих KaTeX; английские куски и речь формул
  помечены для VoiceOver языком `en`.

## 15. Рисунки: профиль SVG

- Элементы только `svg title rect line circle path polygon text tspan`.
  Атрибуты: `xmlns viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points
  dx dy transform fill stroke stroke-width stroke-dasharray stroke-linecap
  stroke-linejoin opacity fill-opacity stroke-opacity font-family font-size
  font-style font-weight text-anchor dominant-baseline`, значения в двойных
  кавычках.
- Нет `style`, `script`, `foreignObject`, `image`, ссылок (`href`), `url(`,
  `data:`, обработчиков `on*`, DTD и инструкций (`<!`, `<?`); сущности только
  `&amp; &lt; &gt; &quot; &apos;` и числовые. До 24 КБ, один корень `<svg>`,
  `viewBox="0 0 W H"`, W 360..450, H 100..600.
- Цвета (`fill`, `stroke` и любой `#rrggbb`) только из палитры, плюс
  `fill="none"`. Шрифт текста не меньше 12 единиц (11 только у tspan
  индексов и степеней), переменные курсивом, минус в видимом тексте U+2212.
- Подписи не мельче 12 px на экране (индексы и степени 11 px), в том числе на
  телефоне. Опорный телефон 375 px: рисунок на всю ширину карточки, 343 px.
  Генератор проверяет `font-size × 343 / W ≥ 12` (у индексов `≥ 11`), то
  есть при `W = 360` не меньше 13 (12), при 400 не меньше 14 (13), при 450 не
  меньше 16 (15). Веб на телефоне отдаёт рисунку всю ширину карточки; уже
  ширины `W × max(12 / текст, 11 / индекс)` рисунок не сжимается, а
  прокручивается внутри своей рамки (телефон уже 375 px), страница вбок не
  едет.
- Контрольная сумма: `sha256` = SHA-256 строки `svg` в UTF-8 (база проверяет
  при вставке; клиент может кэшировать по ней).
- Тёмная тема: отрисовщик заменяет шесть цветов один к одному, одинаково на
  вебе и iPhone:

| Роль | Светлая (в данных) | Тёмная |
|---|---|---|
| paper | `#ffffff` | `#1e1c19` |
| ink | `#191714` | `#f2efe9` |
| muted | `#6b6660` | `#a39d94` |
| grid | `#e4dfd7` | `#2c2925` |
| accent | `#d70217` | `#ff4a57` |
| ok | `#177245` | `#4cc38a` |

- Веб: `<img src="data:image/svg+xml,…" alt="…">` (скрипты в таком контексте
  не выполняются), `alt` из `altRu`/`altKy` по языку интерфейса.
- iPhone (спайк 16.10, PR iPhone 1.1): свой отрисовщик профиля без веб-вида.
  `XMLParser` строит список фигур, SwiftUI `Canvas` рисует их векторно,
  высота по `viewBox`, тёмная тема той же заменой шести цветов,
  `accessibilityLabel` из alt, касание открывает рисунок крупно. Всё вне
  профиля (элемент, атрибут, цвет, сущность, DTD, комментарий, размер)
  отклоняет рисунок целиком, и виден alt. `WKWebView` и готовые картинки из
  сборки не используются (обоснование в `docs/PLAN_CHANGES.md`, 16.10).
- У заданий на рисунке (`figureKey`) alt содержит всё, что нужно для ответа.

## 16. Контент и версии

- Источник: `docs/design/portal/content/csca/` (JSON и SVG в Git), генератор
  `scripts/portal/generate-csca-content-seed.mjs` (`--check`, `--write`),
  миграция контента только INSERT. Правка опубликованного = новая версия
  модуля и новая миграция.
- Выпуск = строка модуля трека (`moduleKey`, `version`) и **полная копия**
  контента: темы, рисунки, задания, уроки, формы привязаны к нему. «Текущий»
  выпуск модуля это последний по `published_at` (`learning_track_modules`);
  главная показывает уроки и формы только его. Ключи тем, заданий, уроков и форм
  стабильны между выпусками; прогресс, журнал, повторение и «пройдено» идут
  по ключам. Завершённая попытка остаётся на строках своего выпуска и читается
  после обновления (проверено на пилотной диагностике).
- Выпуски `csca-math`: **1.0.0** (миграция `286_platform_csca_math_part1`,
  пилот: 3 урока, 30 заданий, формы `csca-math-diagnostic-1` и
  `csca-math-mock-1` на 3 и 6 заданий; заморожена, генератор сверяет её
  sha256) и **1.1.0** (миграция `305_platform_csca_math_part2`, имя по
  суффиксу; 302..304 заняты PR #1248, он сливается первым): все 28 тем с уроком и
  практикой (56 уроков движка), 228 заданий (урок 93, практика 63,
  диагностика 24, пробный 48), 55 рисунков, формы `csca-math-diagnostic-2`
  (24 задания, 30 минут, по 2 на каждый пункт программы, можно закончить
  раньше) и `csca-math-mock-2` (48 заданий, 60 минут, 75 секунд на задание,
  без досрочного завершения). 1.1.0 несёт всё из 1.0.0 без изменений. Формы
  пилота остаются в 1.0.0; ключи `-2` новые, поэтому «последний итог» формы
  не показывает чужой результат. Следствие движка: кто прошёл любую
  диагностику, тому «следующий шаг» уже не предлагает диагностику, и
  ученик, прошедший пилотную на 3 задания, полную начинает сам.
- Задания математики свои (`provenance = evo_authored`); физики и химии
  своих или переделанные из учебников CC BY 4.0 (`adapted_cc_by`, 514; откуда
  взято каждое, в `items/*.json` предмета). Условия на английском, 4
  варианта, один верный, разбор каждого варианта на RU и KY, без калькулятора.
  Пулы `lesson`, `practice`, `diagnostic`, `mock` не пересекаются.
- Поля, которые клиенты печатают простым текстом (переводы терминов, название
  разбора, название урока, подпись таблицы, alt рисунка), не содержат TeX:
  проверяет генератор (`checkPlain`).
- Кыргызский текст ждёт вычитки носителем (`ky_review: pending` в источнике).

### 16а. Открытие предмета

Предмет открывается ученикам только по слову владельца: новая миграция с
одной строкой и перечитыванием схемы. Ни переключателя, ни настройки нет.

```sql
INSERT INTO platform_private.learning_track_releases (track, note)
VALUES ('csca-physics', 'Открыта по слову владельца <дата>.');
NOTIFY pgrst, 'reload schema';
```

После этого веб и приложение сами показывают выбор предмета и авторов
учебников на странице лицензий.

## 17. Веб-отрисовщик

Экраны `/portal/csca/*` (S5.1, тот же PR): парсеры и помощники
`src/lib/portal/csca.ts` (строгая форма ответа, разрезка `$`, замена палитры,
часы теста), транспорт `csca-source.ts`, действия `csca-actions.ts`,
компоненты `src/components/portal/csca/*`, стили
`src/app/(portal)/portal/csca/csca.css`, KaTeX и его стили только в layout
раздела. Один вызов чтения на экран; записи по §6..§11 с request_id клиента;
после записи маршрут не перечитывается. Тест словаря и парсеров:
`tests/portal-csca.test.mjs`.

Обзор экзамена (§19, вкладка «Об экзамене»): `src/components/portal/csca/Overview.tsx`
(серверная часть),
`overview-photo-files.ts` (фото статическим импортом), разбор контента
`src/lib/portal/csca-overview.ts`, тест
`tests/portal-csca-overview.test.mjs`.

## 18. Чего здесь нет

Виджетов `interactive` (веб и iPhone рисуют их `figure_key`), показа
прогресса куратору (решение владельца). Полная
диагностика на 24 задания и пробный тест на 48 заданий есть с выпуска 1.1.0
(§16). Экраны iPhone идут отдельным PR (сборка 1.1, ветка
`izzhackt/csca-prep-ios`).

Перенесено из S5.1 в следующий срез (запись `docs/PLAN_CHANGES.md` от 16.10,
правки по review раунда 1): экран «Нужен ли мне CSCA» (план §9.2 п. 1; с
17.10 общий ответ «кому нужен» даёт обзор §19, выбор предметов под
программу каталога по-прежнему в следующем срезе),
чек-лист «Экзамен из дома» (§9.2 п. 3), три этапа плана до сессии на вебе
(§9.2 п. 2 и §11 выше; веб пока показывает только число дней до экзамена,
iPhone этапы показывает), раздел «Глубже» (§9.2 п. 9). RPC для них в ядре
нет; путь приёмки §9.7.1 пока начинается с календаря и диагностики.

## 19. Обзор экзамена (решение владельца 17.10.2026)

С 31.12.2026 обзор экзамена стоит второй вкладкой «Об экзамене»
(`/portal/csca?view=about`); вкладка «Занятия» (§12а) первая и открыта по
умолчанию. Обзор: что такое CSCA, кому
он нужен, предметы и формат, стоимость, вопросы. Факты подтвердил владелец
17.10.2026; запись `docs/PLAN_CHANGES.md` от 17.10.

- **Контент** один строгий JSON `src/content/csca/overview.json` (как
  `src/content/timelines`): веб читает его через
  `src/lib/portal/csca-overview.ts`, iPhone позже берёт тот же файл
  ресурсом bundle. Структура вся в файле: вводные абзацы, «Кому нужен»
  (`needed`, `notNeeded`), таблица предметов (группы, название EN и
  перевод, язык, минуты, число вопросов с выбором ответа, шкала, статус
  `available | later | none` «в EVO»), таблица взносов (строки
  `minSubjects..maxSubjects`, последняя открыта сверху, CNY), вопросы с
  ответами, подписи столбцов и шаблоны `{n} мин`, `от {min} до {max}`.
- **Правила файла** проверяет парсер при импорте и тест: RU и KY у каждого
  текста, без длинных и коротких тире, без дат в тексте студента (прошедшие
  даты владельца не показываются), без обещаний и слов о партнёрстве,
  сводка и «Кому нужен» повторяют цифры таблиц (306, 5, 450, 700), строки
  взносов без пропусков, ключи фото есть в манифесте. KY ждёт вычитки
  носителем (`kyStatus`).
- **Даты.** Вопрос «Когда проходит экзамен?» не перечисляет дат: он ведёт к
  блоку «Сессии CSCA» (§3, §11, календарь csca.cn: 286 и сверки 313 и 513 с датой
  проверки). Без блока на странице вместо ответа текст `withoutSessions`.
- **Фото** только реальные кампусы Pexels (`src/content/csca/photos.json`,
  манифест лицензий: автор, страница, лицензия, хеши оригинала и файлов,
  точка кадра). Файлы WebP 720 и 1280 и JPEG 720 запасным вариантом, всего
  меньше 600 КБ; веб отдаёт их статическим импортом из `/_next/static/media`
  (путь `/portal/*` в public перехватил бы прокси кабинета). Подписей под
  фото и кнопки «©» нет (решение владельца 07.12.2026): автор и лицензия
  остаются в манифесте, на экран не выводятся; вуз не называется партнёром.
  Логотипов CSC и CSCA и картинок с csca.cn нет.
- **Без свёрнутого листа.** Обзор на своей вкладке всегда открыт; лист,
  который сворачивался у вернувшегося ученика (cookie `csca_overview`), снят
  вместе с редизайном кабинета (#1340).
- **Узкая таблица предметов.** В контейнере уже 700 px факт, одинаковый у
  всех предметов группы (язык, время, число вопросов, шкала), показан один
  раз над её списком сеткой «подпись над значением»; у предмета остаются
  название, «В EVO» и только отличающиеся факты (`cscaGroupFacts`). Данные
  те же, что в широкой таблице. Столбец названия не уже самого длинного
  слова, название не рисуется поверх статуса; в контейнере уже 340 px
  (телефоны до 390 px) статус стоит под названием.
- **iPhone (сборка 1.1, PR #1215).** Те же `overview.json` и `photos.json`
  ресурсами bundle (project.yml, копий нет) и те же файлы WebP 240, 720 и
  1280 (JPEG только для браузеров в bundle не входит, около 360 КБ фото).
  Разбор `CSCAOverviewParser` повторяет веб правило в правило, в том же
  порядке и с тем же текстом ошибки; файл с BOM или повтором ключа
  отклоняется до `JSONDecoder`. Паритет: scripts/portal/write-csca-overview-ios-parity.mjs
  пишет `mobile/src/domain/__tests__/fixtures/csca-overview-parity.json`
  (хеши файлов, отпечатки разобранного обзора, манифеста и подписей
  предметов на RU и KY, решения веба на вариантах файлов, правило «открыт
  или свёрнут»), `CSCAOverviewTests` сверяет с ним порт, node-тест
  требует свежую фикстуру. Обзор стоит секциями `List` над занятиями;
  выбор зрителя в UserDefaults устройства под тем же ключом
  `csca_overview` (`open`, `closed`), правило `выбор ?? !начал` то же.
  Файл кадра по ширине в пикселях (720 для 2x, 1280 для 3x, 240 для
  миниатюры 56 pt), кадр по `objectPosition`, как `object-fit: cover`.
  Предметы: карточка на группу, общие факты сеткой (при крупном шрифте
  одним столбцом), VoiceOver читает у каждого предмета все четыре факта по
  порядку столбцов и «В EVO». Ответ о датах ведёт на экран «Сессии CSCA».
  Если занятия не загрузились, обзор всё равно виден над ошибкой.
