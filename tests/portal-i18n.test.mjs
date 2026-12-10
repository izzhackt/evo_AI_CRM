import assert from "node:assert/strict";
import { test } from "node:test";

import {
  PORTAL_DICTIONARIES,
  formatPortalString,
  getPortalStrings,
} from "../src/lib/portal/i18n.ts";
import { getBoundaryStrings } from "../src/lib/portal/boundary-i18n.ts";
import { getPasswordRecoveryStrings } from "../src/lib/portal/password-recovery-i18n.ts";
import { getSignupConfirmationStrings } from "../src/lib/portal/signup-confirmation-i18n.ts";
import {
  documentReviewDecision,
  documentSlotStatus,
  paymentObligationCategory,
  paymentObligationStatus,
  portalPendingCabinet,
  studentOperationalStage,
  taskStatus,
} from "../src/lib/v3/wording.ts";
import {
  APPLICATION_LABELS,
  STUDY_FIELD_OPTIONS,
} from "../src/lib/student-application-presentation.ts";

// PORT-2 (план §7, тексты): портал двуязычный RU+KY. Пропущенный или пустой
// кыргызский ключ — это ошибка сборки словаря, а не повод молча показать
// английский текст.
test("every portal namespace ships a complete, non-empty Kyrgyz dictionary", () => {
  const namespaces = Object.keys(PORTAL_DICTIONARIES);
  assert.ok(namespaces.length > 0);

  for (const namespace of namespaces) {
    const { ru, ky } = PORTAL_DICTIONARIES[namespace];
    assert.deepEqual(
      Object.keys(ky).sort(),
      Object.keys(ru).sort(),
      `ky keys must mirror ru keys in namespace "${namespace}"`,
    );
    for (const locale of ["ru", "ky"]) {
      for (const [key, value] of Object.entries(PORTAL_DICTIONARIES[namespace][locale])) {
        assert.equal(typeof value, "string", `${namespace}.${key} (${locale})`);
        assert.notEqual(value.trim(), "", `${namespace}.${key} (${locale}) must not be empty`);
      }
    }
  }
});

test("portal strings resolve ky strictly and en deliberately falls back to ru", () => {
  const ky = getPortalStrings("shell", "ky");
  assert.equal(ky.logout, "Чыгуу");
  assert.equal(ky["nav.universities"], "Университеттер");

  const ru = getPortalStrings("shell", "ru");
  assert.equal(ru.logout, "Выйти");

  // Портал не имеет английской версии: en-локаль существующего механизма
  // (src/lib/i18n.ts) резолвится в RU, никогда не в случайный английский.
  assert.equal(getPortalStrings("shell", "en"), PORTAL_DICTIONARIES.shell.ru);
});

// PORT-3a: шаблонные маркеры вида {date}/{count}/{author} обязаны совпадать
// между RU и KY — иначе подстановка молча оставит «{...}» в одной из локалей.
test("placeholder markers agree between ru and ky in every namespace", () => {
  const markers = (value) =>
    [...value.matchAll(/\{(\w+)\}/gu)].map((match) => match[1]).sort();
  for (const namespace of Object.keys(PORTAL_DICTIONARIES)) {
    const { ru, ky } = PORTAL_DICTIONARIES[namespace];
    for (const key of Object.keys(ru)) {
      assert.deepEqual(markers(ky[key]), markers(ru[key]), `${namespace}.${key}`);
    }
  }
});

// PORT-3a: каталог «Атлас» говорит на обоих языках, включая доменные подписи
// уровней/статусов и честные строки карты.
test("universities dictionary covers levels and honest map lines", () => {
  const ru = getPortalStrings("universities", "ru");
  const ky = getPortalStrings("universities", "ky");
  assert.equal(ru.detailLead, "Программы и условия поступления.");
  assert.equal(ky.viewCities, "Шаарлар");
  assert.equal(ky["level.foundation"], "Даярдоо программасы");
  for (const strings of [ru, ky]) {
    assert.ok(strings.mapWithoutPoint.includes("{count}"));
  }
});

// PORT-6a: русские значения admission-словаря — якоря production-смоука
// (смоук-аккаунт живёт с language=ru); их изменение ломает
// scripts/release/evo-production-browser-smoke.mjs и допустимо только совместным PR
// со смоук-скриптом и его контракт-тестом.
test("admission ru values keep the production smoke anchors byte-for-byte", () => {
  const ru = getPortalStrings("admission", "ru");
  assert.equal(ru.overviewTitle, "Моё поступление");
  assert.equal(ru.documentsTitle, "Документы");
  assert.equal(ru.checklistHeading, "Чеклист");
  assert.equal(ru.documentsEmptyTitle, "Список документов пока пуст");
});

// PORT-6a: доменные статусы admission-словаря — локализуемая портальная
// обёртка над staff-словарём src/lib/v3/wording.ts. RU обязан совпадать
// байт-в-байт: одна и та же величина не должна звучать по-разному у staff
// и студента, а staff-файл в портал не импортируется (кроме этого теста).
test("admission ru domain statuses mirror the staff wording byte-for-byte", () => {
  const ru = getPortalStrings("admission", "ru");
  for (const [prefix, mapper, values] of [
    // «rejected» сознательно расходится (10.12.2026, владелец): студенту — тот же шаг «Нужно исправить», сотруднику — «Отклонён».
    ["docStatus", documentSlotStatus, ["required", "submitted", "approved", "correction_required"]],
    ["reviewDecision", documentReviewDecision, ["approved", "correction_required"]],
    ["payStatus", paymentObligationStatus, ["pending", "partially_paid", "paid", "overdue"]],
    ["payCategory", paymentObligationCategory, ["evo_service_fee", "third_party_cost"]],
    ["taskStatus", taskStatus, ["open", "in_progress", "blocked", "done", "completed", "cancelled", "overdue"]],
    // PORT-8c: операционный этап дела на обзоре «Моего поступления».
    ["stage", studentOperationalStage, [
      "contract_confirmed", "admissions_handoff", "intake", "profile_and_route",
      "documents", "applications", "decisions", "visa_and_predeparture",
      "arrival_and_adaptation", "completed", "closed",
    ]],
  ]) {
    for (const value of values) {
      assert.equal(ru[`${prefix}.${value}`], mapper(value), `${prefix}.${value}`);
    }
  }
  // Для студента «отклонён» и «нужно исправить» — одно название и одно решение.
  assert.equal(ru["docStatus.rejected"], ru["docStatus.correction_required"]);
  assert.equal(ru["reviewDecision.rejected"], ru["reviewDecision.correction_required"]);
  assert.equal(documentSlotStatus("rejected"), "Отклонён");
  // Нестандартный этап показывается честным общим словом, RU — как у staff.
  assert.equal(ru.stageCustom, studentOperationalStage("nonstandard_stage_value"));
  // Словарь pending-кабинета переехал в admission.pending* без изменения RU.
  assert.equal(ru.pendingHeading, portalPendingCabinet.heading);
  assert.equal(ru.pendingManagerNotice, portalPendingCabinet.managerNotice);
  assert.equal(ru.pendingApplicationHeading, portalPendingCabinet.applicationHeading);
  assert.equal(ru.pendingApplicationHint, portalPendingCabinet.applicationHint);
  assert.equal(ru.pendingApplicationLink, portalPendingCabinet.applicationLink);
  // KY-словарь закрывает те же доменные ключи собственными значениями,
  // не транслитерацией RU.
  const ky = getPortalStrings("admission", "ky");
  assert.notEqual(ky["docStatus.approved"], ru["docStatus.approved"]);
  assert.notEqual(ky["payStatus.paid"], ru["payStatus.paid"]);
});

// PORT-8c: анкета /apply двуязычна. RU-подписи доменных опций (opt.*) обязаны
// байт-в-байт совпадать с APPLICATION_LABELS — staff читает те же величины
// по-русски через formatStudentApplicationAnswers, и одна и та же опция не
// должна звучать по-разному на статусном экране студента и в staff-профиле.
test("apply ru option labels mirror APPLICATION_LABELS byte-for-byte", () => {
  const ru = getPortalStrings("apply", "ru");
  const ky = getPortalStrings("apply", "ky");
  const optionKeys = Object.keys(ru)
    .filter((key) => key.startsWith("opt."))
    .map((key) => key.slice("opt.".length));
  assert.ok(optionKeys.length >= 40);
  for (const key of optionKeys) {
    assert.equal(ru[`opt.${key}`], APPLICATION_LABELS[key], `opt.${key}`);
  }
  // Направления обучения: значение в анкете остаётся каноническим RU-текстом,
  // field.* — только подпись для показа; RU-подпись равна значению.
  for (const field of STUDY_FIELD_OPTIONS) {
    assert.equal(ru[`field.${field}`], field, field);
    assert.equal(typeof ky[`field.${field}`], "string", field);
  }
  // KY-словарь — собственные значения, не копия RU.
  assert.notEqual(ky["opt.CN"], ru["opt.CN"]);
  assert.notEqual(ky["opt.autumn"], ru["opt.autumn"]);
  // Якорные строки формы: RU остаётся байт-в-байт прежним (HARD-ограничение
  // PORT-8c — существующие RU-тексты анкеты не меняются). Исключение по решению
  // пользователя 07.11.2026 (345): согласие анкеты принимает ещё и Политику
  // конфиденциальности ({policy} — ссылка), новая версия согласия.
  assert.equal(
    ru.consentLabel,
    "Согласен передать анкету команде EVO для рассмотрения заявки и связи со мной по вопросам поступления и принимаю {policy}.",
  );
  assert.equal(ru.consentPolicyLink, "Политику конфиденциальности");
  assert.ok(ky.consentLabel.includes("{policy}") && ky.aiConsentLabel.includes("Anthropic (Claude, АКШ)"));
  assert.ok(ru.aiConsentLabel.includes("Anthropic (Claude, США) и Google (Gemini)"), "the AI box names who processes the data");
  assert.equal(ru.stepOf, "Шаг {step} из {total}");
});

test("template substitution fills named values and leaves unknown markers visible", () => {
  assert.equal(
    formatPortalString("Открываем раздел «{label}»", { label: "Тесты" }),
    "Открываем раздел «Тесты»",
  );
  assert.equal(formatPortalString("{missing}", {}), "{missing}");
});

// Решение владельца 14.11.2026: напоминаний о данных на рабочих экранах кабинета и приложений нет. Политика, согласие
// на передачу данных и ИИ показываются только при регистрации и онбординге (анкета, экран «Конфиденциальность»), где
// студент читает и ставит галочки. Словарь этих экранов — `apply`, `consentGate`; `accountDeletion` делит анкета и экран
// ожидания (кабинет не рисует его пояснения, см. `LOOKS.portal.notes`). Всё остальное — рабочие экраны (кабинет и оба
// приложения читают этот же словарь): такие фразы там запрещены, а найденные удаляются.
const DATA_TEXT_NAMESPACES = new Set(["apply", "consentGate", "accountDeletion"]);
// Единственные строки о конфиденциальности на рабочих экранах: заголовок секции «Профиля» и ссылка на политику.
const ALLOWED_DATA_KEYS = new Set(["profile.privacyHeading", "profile.privacyPolicy", "profile.supportLink"]);
const DATA_REMINDER = [
  // `\b` не видит границу после кириллицы, поэтому конец слова задан отрицательным просмотром вперёд.
  /видите только|видит только|только вы(?![\p{L}\p{N}_])|только вам(?![\p{L}\p{N}_])|только сам(?![\p{L}\p{N}_])|видны только/iu,
  /сиз гана|өзүңүз гана|гана көрөсүз|гана көрөт/iu,
  /вирус|антивирус/iu,
  /Anthropic|Gemini|Claude/u,
  /не передаётся куратору|не показываются сотрудникам|без вашего имени|обезлич/iu,
  /кураторго берилбейт|атыңызсыз|кызматкерлерине көрсөтүлбөйт|жеке маалыматтарсыз/iu,
  /только в вашем кабинете|только на вашем портале|не назначает куратору|кабинетиңизде гана|порталыңызда гана|кураторго тапшырма дайындабайт/iu,
  /конфиденциальн|купуялык|политик\S* (?:приват|конфиден)/iu,
  /хранятся закрыто|жабык сакталат/iu,
];

test("working screens carry no data reminders in RU or KY (owner, 14.11.2026)", () => {
  for (const [namespace, dictionary] of Object.entries(PORTAL_DICTIONARIES)) {
    if (DATA_TEXT_NAMESPACES.has(namespace)) continue;
    for (const locale of ["ru", "ky"]) {
      for (const [key, value] of Object.entries(dictionary[locale])) {
        if (ALLOWED_DATA_KEYS.has(`${namespace}.${key}`)) continue;
        for (const pattern of DATA_REMINDER) {
          assert.doesNotMatch(value, pattern, `${namespace}.${key} (${locale}) is a data reminder on a working screen`);
        }
      }
    }
  }
  // Что осталось на рабочем экране: одна секция «Профиля». Объяснений, дат решения и второй кнопки в ней нет.
  assert.equal(PORTAL_DICTIONARIES.profile.ru.privacyHeading, "Конфиденциальность");
  assert.equal(PORTAL_DICTIONARIES.profile.ru.privacyPolicy, "Политика конфиденциальности");
  assert.equal(PORTAL_DICTIONARIES.aiConsent.ru.revoke, "Отозвать согласие на ИИ");
});

// Слово владельца 04.12.2026 (CLAUDE.md, правило 8): одно слово «Портал», в тексте интерфейса нет «кабинет». Здесь исключений нет: подсказки про
// чужие личные кабинеты (вузов, центров экзаменов) лежат в `document-guides.ts`, это не словарь портала.
test("student portal texts say «портал», never «кабинет» (RU and KY, owner 04.12.2026)", () => {
  const OLD_WORD = /кабинет|cabinet/iu;
  const found = [];
  const walk = (value, path) => {
    if (typeof value === "string") {
      if (OLD_WORD.test(value)) found.push(path);
    } else if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`);
    }
  };
  for (const [namespace, dictionary] of Object.entries(PORTAL_DICTIONARIES)) {
    for (const locale of ["ru", "ky"]) walk(dictionary[locale], `${namespace}.${locale}`);
  }
  for (const locale of ["ru", "ky"]) {
    walk(getBoundaryStrings(locale), `boundary.${locale}`);
    walk(getPasswordRecoveryStrings(locale), `recovery.${locale}`);
  }
  assert.deepEqual(found, []);
});

// 05.12.2026 (владелец): на экранах регистрации — анкета /apply, «Регистрация по приглашению», подтверждение почты и
// ссылка «Регистрация по ссылке» на входе — слово «портал», а не «аккаунт» (CLAUDE.md, правило 8). «Удалить аккаунт»
// и тексты согласий живут в своих словарях и здесь не проверяются: их требуют магазины и версии согласий.
test("registration screens speak of the portal, never of an «аккаунт», in Russian and Kyrgyz", () => {
  for (const locale of ["ru", "ky"]) {
    const apply = getPortalStrings("apply", locale);
    const confirmation = getSignupConfirmationStrings(locale);
    for (const [key, value] of [...Object.entries(apply), ...Object.entries(confirmation)]) {
      assert.doesNotMatch(value, /аккаунт/iu, `${locale}: ${key}`);
    }
    assert.match(apply.loginLink, /портал/iu, `${locale}: the sign-in link names the portal`);
    assert.ok(apply.registerLink.length > 0, `${locale}: the sign-in page links to registration`);
  }
});
