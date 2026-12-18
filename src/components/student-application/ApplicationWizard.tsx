"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { EvoLogo } from "@/components/platform/brand/EvoLogo";
import type { Locale } from "@/lib/i18n-data";
import { formatPortalString, getPortalStrings } from "@/lib/portal/i18n";
import {
  isStudentApplicationCountry, STUDENT_APPLICATION_CONSENT_VERSION, STUDENT_APPLICATION_EDUCATION_LEVELS,
  STUDENT_APPLICATION_FUNDING_SOURCES, STUDENT_APPLICATION_GRADE_SCALES, STUDENT_APPLICATION_INTAKE_SEASONS,
  STUDENT_APPLICATION_STUDY_LEVELS, STUDENT_APPLICATION_TUITION_BUDGETS, validateStudentApplicationDraft,
  type StudentApplicationDraft,
} from "@/lib/student-application-contract";
import { ENGLISH_EXAMS, localizedCountryLabel, NATIONALITY_COUNTRIES, STUDY_FIELD_OPTIONS } from "@/lib/student-application-presentation";
import { registerStudentAction } from "@/lib/student-signup-actions";
import { STUDY_COUNTRY_UNDECIDED } from "@/lib/study-countries";
import { CountryTiles } from "./CountryTiles";
import { SignupConfirmationPending } from "./SignupConfirmationPending";
import { getSignupConfirmationStrings } from "@/lib/portal/signup-confirmation-i18n";
import { ApplyLangSwitcher } from "./ApplyLangSwitcher";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { Theme } from "@/lib/theme";
import { isTechnicalStudentEmail } from "@/lib/student-account-contract";
import { AI_CONSENT_PRIVACY_URL } from "@/lib/portal/ai-consent";
import { APPLICATION_DRAFT_KEY, LEGACY_APPLICATION_DRAFT_KEY, applicationDraftFresh, serializeApplicationDraft } from "@/lib/student-application-draft-storage";
import styles from "./ApplicationWizard.module.css";

// #1362: черновик в localStorage без пароля и согласий, с отметкой времени и сроком 30 дней
// (src/lib/student-application-draft-storage.ts).
const STORAGE_KEY = APPLICATION_DRAFT_KEY;
const LEGACY_SESSION_KEY = LEGACY_APPLICATION_DRAFT_KEY;
const INPUT = "min-h-12 w-full rounded-ctl border border-control-edge bg-surface px-3.5 py-3 text-base text-fg outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-focus-ring/25";
// PORT-8c: подписи шагов — неймспейс apply (RU байт-в-байт прежние строки,
// KY полный); порядок ключей — порядок шагов wizard'а.
// #1362: семь шагов вместо девяти, как в приложении: «Образование» и «Ступень» слиты в educationLevels, «Гражданство» и
// «Английский» в nationalityEnglish; набор вопросов и контракт сервера прежние (аккаунт создаётся на последнем шаге).
const STEP_KEYS = ["countries", "intake", "educationLevels", "fields", "nationalityEnglish", "budget", "account"] as const;
const LAST_STEP = STEP_KEYS.length - 1;
type WizardState = {
  requestId: string; firstName: string; lastName: string; phone: string; destinationCountries: string[];
  intakeSeason: string; intakeYear: string; educationLevel: string; averageGrade: string; gradeScale: string;
  studyFields: string[]; studyLevels: string[]; nationality: string; englishMode: string; englishExam: string;
  englishScore: string; englishLevel: string; tuitionBudget: string; fundingSource: string; consent: boolean;
};

/**
 * 282: only the countries the анкета offers now survive a saved draft (a country
 * that left the list is dropped, the student chooses again); «Пока не решил»
 * stays only alone.
 */
function currentDestinations(list: readonly string[]): string[] {
  const kept = list.filter(isStudentApplicationCountry);
  return kept.includes(STUDY_COUNTRY_UNDECIDED) && kept.length > 1 ? kept.filter((code) => code !== STUDY_COUNTRY_UNDECIDED) : kept;
}

/** PORT-1b: bounded invited-name prefill; never a substitute for the draft. */
export type ApplicationNamePrefill = { firstName: string; lastName: string };

function initialState(requestId: string, draft: StudentApplicationDraft | null, namePrefill: ApplicationNamePrefill | null = null): WizardState {
  return {
    requestId, firstName: draft?.firstName ?? namePrefill?.firstName ?? "", lastName: draft?.lastName ?? namePrefill?.lastName ?? "", phone: draft?.phone ?? "",
    destinationCountries: currentDestinations(draft?.destinationCountries ?? []), intakeSeason: draft?.intakeSeason ?? "",
    intakeYear: draft ? String(draft.intakeYear) : "", educationLevel: draft?.educationLevel ?? "",
    averageGrade: draft ? String(draft.averageGrade) : "", gradeScale: draft?.gradeScale ?? "5",
    studyFields: draft?.studyFields ?? [], studyLevels: draft?.studyLevels ?? [], nationality: draft?.nationality ?? "",
    englishMode: draft?.english.mode ?? "", englishExam: draft?.english.mode === "exam" ? draft.english.exam : "ielts",
    englishScore: draft?.english.mode === "exam" ? String(draft.english.score) : "",
    englishLevel: draft?.english.mode === "self" ? draft.english.level : "",
    tuitionBudget: draft?.tuitionBudget ?? "", fundingSource: draft?.fundingSource ?? "", consent: false,
  };
}

function questionnaire(values: WizardState): unknown {
  const { englishMode, englishExam, englishScore, englishLevel, ...rest } = values;
  return { ...rest, firstName: rest.firstName.trim(), lastName: rest.lastName.trim(), phone: rest.phone.trim(),
    schemaVersion: 1, intakeYear: Number(rest.intakeYear), averageGrade: Number(rest.averageGrade),
    english: englishMode === "exam" ? { mode: "exam", exam: englishExam, score: Number(englishScore) } : { mode: "self", level: englishLevel },
    consentVersion: STUDENT_APPLICATION_CONSENT_VERSION };
}

function restoredState(raw: string, base: WizardState): { values: WizardState; step: number } | null {
  try {
    const parsed = JSON.parse(raw);
    if (!applicationDraftFresh(parsed, Date.now())) return null;
    if (!parsed || typeof parsed !== "object" || !parsed.values || typeof parsed.values !== "object") return null;
    const values = { ...base };
    for (const key of Object.keys(base) as (keyof WizardState)[]) {
      const v = parsed.values[key];
      if (Array.isArray(base[key])) {
        if (Array.isArray(v) && v.length <= 15 && v.every((s) => typeof s === "string" && s.length <= 100)) Object.assign(values, { [key]: v });
      } else if (typeof v === typeof base[key] && (typeof v !== "string" || v.length <= 100)) Object.assign(values, { [key]: v });
    }
    values.destinationCountries = currentDestinations(values.destinationCountries);
    // 345: a tick saved before the release was given to the old text; the student confirms the boxes again.
    values.consent = false;
    return { values, step: Number.isInteger(parsed.step) ? Math.max(0, Math.min(LAST_STEP, parsed.step)) : 0 };
  } catch { return null; }
}

function Choice({ selected, children, onClick }: { selected: boolean; children: React.ReactNode; onClick: () => void }) {
  return <button type="button" aria-pressed={selected} onClick={onClick}
    className={`flex min-h-16 items-center justify-between gap-4 rounded-ctl border px-4 py-4 text-left text-base font-medium ${styles.press} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${selected ? "border-accent bg-accent-weak text-accent-text" : "border-border bg-surface text-fg hover:border-control-edge hover:bg-surface-2"}`}>
    {children}<span aria-hidden="true" className={`grid size-5 shrink-0 place-items-center rounded-full border text-xs ${selected ? "border-accent bg-accent text-on-accent" : "border-control-edge"}`}>{selected ? "✓" : ""}</span>
  </button>;
}

export function ApplicationWizard({ requestId, draft = null, signedInEmail = null, draftOwnerId = null, expectedRevision = 0, namePrefill = null, year, locale = "ru", theme = "light", accountDeletionHref = null, inviteToken = "" }: {
  requestId: string; draft?: StudentApplicationDraft | null; signedInEmail?: string | null; draftOwnerId?: string | null; expectedRevision?: number; namePrefill?: ApplicationNamePrefill | null; year: number; locale?: Locale; theme?: Theme;
  /** 341: личная ссылка для регистрации (без неё новый аккаунт не создаётся); у вошедшего — пусто. */
  inviteToken?: string;
  /** 280: вошедший аккаунт видит «Удалить аккаунт» в шапке анкеты. */
  accountDeletionHref?: string | null;
}) {
  const strings = getPortalStrings("apply", locale);
  // Доменные подписи опций: как прежний `LABELS[key] ?? key`, но из словаря.
  const opt = (key: string) => (strings as Record<string, string>)[`opt.${key}`] ?? key;
  const fieldLabel = (value: string) => (strings as Record<string, string>)[`field.${value}`] ?? value;
  const storageKey = draftOwnerId ? `${STORAGE_KEY}:${draftOwnerId}:${expectedRevision}` : STORAGE_KEY;
  const [values, setValues] = useState(() => initialState(requestId, draft, namePrefill));
  const [step, setStep] = useState(0);
  // Личная ссылка (341) — по желанию с 10.12.2026: если сервер её не принял, повторная отправка идёт без неё.
  const [invite, setInvite] = useState(inviteToken);
  // Шаг анкеты (ApplicationWizard.module.css): направление последнего перехода
  // и номер уходящего шага, пока тот дорисовывает выход. Восстановленный из
  // sessionStorage шаг — не переход: направления и «призрака» нет.
  const [travel, setTravel] = useState<"none" | "forward" | "back">("none");
  const [leavingStep, setLeavingStep] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [customField, setCustomField] = useState("");
  const [fieldSearch, setFieldSearch] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  // 345: the required AI-assistants box is not part of the анкета; the server writes it as the student's AI consent.
  const [aiConsent, setAiConsent] = useState(false);
  const [result, action, pending] = useActionState(registerStudentAction, { status: "idle" } as const);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- ответ сервера «invite» сбрасывает поле приглашения
  useEffect(() => { if (result.status === "invite") setInvite(""); }, [result]);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  // Время создания черновика сохраняется при перезаписи: срок 30 дней считается от первого сохранения.
  const createdAt = useRef<number | null>(null);
  // После принятия регистрации черновик стирается и больше не пишется.
  const finished = useRef(false);
  // «Ответы сохранены на этом устройстве» говорится только после успешной записи в хранилище.
  const [savedHere, setSavedHere] = useState(false);
  useEffect(() => {
    // Restore the external browser draft only after hydration; it contains no password and no consents.
    {
      try {
        // Старый черновик вкладки (девять шагов) не читается и не оставляется в хранилище.
        try { sessionStorage.removeItem(LEGACY_SESSION_KEY); } catch { /* sessionStorage is optional */ }
        let raw = localStorage.getItem(storageKey);
        // A duplicate signup response cannot prove account creation. Only resume
        // its local draft after login proves the same submitted email.
        if (!raw && signedInEmail && expectedRevision === 0 && !draft) {
          const anonymous = localStorage.getItem(STORAGE_KEY);
          if (anonymous && JSON.parse(anonymous).submittedEmail === signedInEmail.toLowerCase()) raw = anonymous;
        }
        if (raw) {
          const stored = JSON.parse(raw);
          if (!applicationDraftFresh(stored, Date.now())) {
            // Без отметки времени или старше 30 дней: удалить и начать заново.
            localStorage.removeItem(storageKey);
            raw = null;
          } else {
            createdAt.current = stored.createdAt;
            const saved = restoredState(raw, initialState(requestId, draft, namePrefill));
            // eslint-disable-next-line react-hooks/set-state-in-effect -- черновик из localStorage доступен только после монтирования
            if (saved) { setValues(saved.values); setStep(saved.step); }
            setSubmittedEmail(String(stored.submittedEmail ?? "").slice(0, 254));
            setAccountEmail(String(stored.accountEmail ?? stored.submittedEmail ?? "").slice(0, 254));
          }
        }
      } catch { /* The form still works when browser storage is disabled. */ }
    }
    setLoaded(true);
  }, [draft, requestId, storageKey, signedInEmail, expectedRevision, namePrefill]);
  useEffect(() => {
    if (!loaded || finished.current) return;
    try {
      createdAt.current ??= Date.now();
      localStorage.setItem(storageKey, serializeApplicationDraft(values, step, submittedEmail, accountEmail, createdAt.current));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- признак «сохранено на устройстве» следует за записью в localStorage
      setSavedHere(true);
    } catch { setSavedHere(false); /* No false save claim is made when storage is unavailable. */ }
  }, [loaded, values, step, submittedEmail, accountEmail, storageKey]);
  useEffect(() => { if (moved.current) heading.current?.focus(); }, [step]);
  function update<K extends keyof WizardState>(key: K, value: WizardState[K]) { setValues((old) => ({ ...old, [key]: value })); setError(""); }
  function toggle(key: "destinationCountries" | "studyFields" | "studyLevels", value: string) {
    // «Пока не решил» и страны взаимоисключающие: выбор одного снимает другое.
    if (key === "destinationCountries" && !values.destinationCountries.includes(value)) {
      update(key, value === STUDY_COUNTRY_UNDECIDED ? [value] : [...values.destinationCountries.filter((item) => item !== STUDY_COUNTRY_UNDECIDED), value]);
      return;
    }
    const list = values[key];
    const limit = key === "studyFields" ? 10 : key === "studyLevels" ? 6 : 15;
    if (!list.includes(value) && list.length >= limit) { setError(formatPortalString(strings.limitError, { limit: String(limit) })); return; }
    update(key, list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  }
  function changeStep(next: number) {
    moved.current = true; setError("");
    // При prefers-reduced-motion выхода нет: уходящий шаг не создаём вовсе (вызов из
    // обработчика — на клиенте, гидратации это не касается).
    const reduceMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTravel(next > step ? "forward" : "back"); setLeavingStep(reduceMotion ? null : step);
    setStep(next);
  }
  // Уходящий шаг живёт столько, сколько длится выход, и не дольше: таймер, а не
  // animationend — при prefers-reduced-motion анимации нет и события не будет.
  useEffect(() => {
    if (leavingStep === null) return;
    const timer = setTimeout(() => setLeavingStep(null), 260);
    return () => clearTimeout(timer);
  }, [leavingStep, step]);
  function validateStep(): boolean {
    const messages = [
      // 282: only what the wizard offers; the server still accepts legacy codes from old clients.
      values.destinationCountries.length && values.destinationCountries.every(isStudentApplicationCountry) ? "" : strings["validation.countries"],
      values.intakeSeason && values.intakeYear ? "" : strings["validation.intake"],
      // #1362: образование и ступень — один шаг, те же две проверки по порядку вопросов.
      !(values.educationLevel && values.averageGrade !== "") ? strings["validation.education"] : values.studyLevels.length ? "" : strings["validation.levels"],
      values.studyFields.length ? "" : strings["validation.fields"],
      // #1362: гражданство и английский — один шаг.
      !NATIONALITY_COUNTRIES.includes(values.nationality) ? strings["validation.nationality"]
        : values.englishMode === "exam" ? (values.englishScore !== "" ? "" : strings["validation.englishScore"]) : values.englishMode === "self" && values.englishLevel ? "" : strings["validation.english"],
      values.tuitionBudget && values.fundingSource ? "" : strings["validation.budget"],
      validateStudentApplicationDraft(questionnaire(values)) ? "" : strings["validation.review"],
    ];
    if (messages[step]) { setError(messages[step]); return false; }
    return form.current?.reportValidity() ?? false;
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    if (step !== LAST_STEP) { event.preventDefault(); if (validateStep()) changeStep(step + 1); }
    else if (!validateStep()) event.preventDefault();
    else setSubmittedEmail(String(new FormData(event.currentTarget).get("email") ?? "").trim().toLowerCase());
  }
  function preserveAnswers(event: FormEvent<HTMLFormElement>) {
    // A returned action error still resolves the action and triggers React's
    // native form reset. Retain answers; passwords stay out of draft storage.
    event.preventDefault();
    const password = event.currentTarget.elements.namedItem("password");
    if (password instanceof HTMLInputElement) password.value = "";
  }
  useEffect(() => {
    if (result.status === "pending_confirmation") {
      // Регистрация принята сервером (ответы лежат в её подтверждении): черновик на устройстве больше не нужен.
      finished.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- черновик снят после принятой регистрации: синхронизация с браузерным хранилищем
      setSavedHere(false);
      try { localStorage.removeItem(storageKey); } catch { /* nothing to clear */ }
    }
    if (result.status === "pending_confirmation" || result.status === "create_unknown") {
      const password = form.current?.elements.namedItem("password");
      if (password instanceof HTMLInputElement) password.value = "";
      setShowPassword(false);
      if (result.status === "create_unknown") heading.current?.focus();
    }
  }, [result, storageKey]);
  const exam = ENGLISH_EXAMS[values.englishExam as keyof typeof ENGLISH_EXAMS] ?? ENGLISH_EXAMS.ielts;
  const years = Array.from({ length: 7 }, (_, i) => year + i);
  const searchLocale = locale === "ky" ? "ky" : "ru";
  // Короткие списки — «таблетки», как на сайте EVO, а не выпадающие списки (владелец 18.12).
  const pills = (label: string, items: readonly { value: string; label: string }[], current: string, onPick: (value: string) => void) => <fieldset><legend className="mb-3 text-sm font-semibold text-fg-2">{label}</legend><div className="flex flex-wrap gap-2">{items.map((item) => <button key={item.value} type="button" aria-pressed={current === item.value} onClick={() => onPick(item.value)} className={`min-h-11 rounded-full border px-5 text-[15px] font-semibold ${styles.press} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${current === item.value ? "border-fg bg-fg text-bg" : "border-border bg-surface text-fg hover:border-control-edge"}`}>{item.label}</button>)}</div></fieldset>;
  const select = (key: keyof WizardState, label: string, keys: readonly string[]) => pills(label, keys.map((value) => ({ value, label: opt(value) })), String(values[key]), (value) => update(key, value));
  const [policyBefore, policyAfter = ""] = strings.consentLabel.split("{policy}");
  const policyLabel = <>{policyBefore}<a href={AI_CONSENT_PRIVACY_URL} target="_blank" rel="noopener noreferrer"
    className="font-medium text-accent-text underline underline-offset-4">{strings.consentPolicyLink}</a>{policyAfter}</>;
  const stepCopyFor = (s: number) => s === 0 || s === 3 ? strings.copyMulti : s === 5 ? strings.copyBudget : s === LAST_STEP ? strings.copyAccount : "";
  const serverError = result.status === "password" ? strings["server.password"]
    : result.status === "password_too_long" ? strings["server.password_too_long"]
      : result.status === "rate_limit" ? strings["server.rate_limit"]
      : result.status === "conflict" ? strings["server.conflict"]
        : result.status === "invalid" ? strings["server.invalid"]
          : result.status === "invite" ? strings["server.invite"]
          : result.status === "unavailable" ? strings["server.unavailable"] : "";
  // Содержимое шага рисует одна функция: живой шаг и «призрак» уходящего
  // (анимация шага, см. ApplicationWizard.module.css) — один и тот же JSX.
  const renderStep = (s: number, live: boolean) => <>
    <h1 tabIndex={-1} ref={live ? heading : undefined} className="max-w-2xl text-3xl font-extrabold leading-tight tracking-tight outline-none sm:text-[40px] sm:leading-[1.1]">{s === LAST_STEP && signedInEmail ? strings.contactsHeading : strings[`question.${STEP_KEYS[s]}`]}</h1>
    {stepCopyFor(s) && <p className="mt-2 text-sm leading-6 text-fg-2 sm:text-base">{stepCopyFor(s)}</p>}
    <div className="mt-6 space-y-5">
      {s === 0 && <CountryTiles locale={locale} selected={values.destinationCountries} onToggle={(code) => toggle("destinationCountries", code)} />}
      {s === 1 && <div className="max-w-2xl space-y-7">{select("intakeSeason", strings.intakeLabel, STUDENT_APPLICATION_INTAKE_SEASONS)}{pills(strings.yearLabel, years.map((y) => ({ value: String(y), label: String(y) })), values.intakeYear, (value) => update("intakeYear", value))}</div>}
      {s === 2 && <div className="max-w-xl space-y-5">{select("educationLevel", strings.educationLabel, STUDENT_APPLICATION_EDUCATION_LEVELS)}<div className="grid gap-5 sm:grid-cols-2"><label className="grid gap-2 text-sm font-medium text-fg-2">{strings.gradeLabel}<input className={INPUT} type="number" min="0" max={Number(values.gradeScale)} step="0.01" required value={values.averageGrade} onChange={(e) => update("averageGrade", e.target.value)} inputMode="decimal" /></label><label className="grid gap-2 text-sm font-medium text-fg-2">{strings.gradeScaleLabel}<select className={INPUT} value={values.gradeScale} onChange={(e) => update("gradeScale", e.target.value)}>{STUDENT_APPLICATION_GRADE_SCALES.map((scale) => <option key={scale} value={scale}>{formatPortalString(strings.gradeScaleOf, { scale })}</option>)}</select></label></div><div className="space-y-3"><p className="text-sm font-medium text-fg-2">{strings["question.levels"]}</p><p className="text-sm leading-6 text-fg-2">{strings.copyMulti}</p><div className="grid gap-3 sm:grid-cols-2">{STUDENT_APPLICATION_STUDY_LEVELS.map((level) => <Choice key={level} selected={values.studyLevels.includes(level)} onClick={() => toggle("studyLevels", level)}>{opt(level)}</Choice>)}</div></div></div>}
      {s === 3 && <><label className="grid gap-2 text-sm font-medium text-fg-2">{strings.fieldSearchLabel}<input className={INPUT} value={fieldSearch} onChange={(e) => setFieldSearch(e.target.value)} placeholder={strings.fieldSearchPlaceholder} type="search" /></label><div className="grid gap-3 sm:grid-cols-2">{STUDY_FIELD_OPTIONS.filter((item) => item.toLocaleLowerCase("ru").includes(fieldSearch.toLocaleLowerCase(searchLocale)) || fieldLabel(item).toLocaleLowerCase(searchLocale).includes(fieldSearch.toLocaleLowerCase(searchLocale))).map((field) => <Choice key={field} selected={values.studyFields.includes(field)} onClick={() => toggle("studyFields", field)}>{fieldLabel(field)}</Choice>)}</div><div className="flex flex-wrap gap-2">{values.studyFields.filter((s) => !(STUDY_FIELD_OPTIONS as readonly string[]).includes(s)).map((s) => <button type="button" key={s} onClick={() => toggle("studyFields", s)} className="min-h-11 rounded-ctl border border-accent bg-accent-weak px-3 text-sm text-accent-text" aria-label={formatPortalString(strings.removeField, { field: s })}>{s} ×</button>)}</div><div className="flex items-end gap-3"><label className="grid min-w-0 flex-1 gap-2 text-sm font-medium text-fg-2">{strings.customFieldLabel}<input className={INPUT} maxLength={100} value={customField} onChange={(e) => setCustomField(e.target.value)} /></label><button type="button" disabled={!customField.trim()} onClick={() => { const field = customField.trim(); if (field && !values.studyFields.includes(field)) toggle("studyFields", field); setCustomField(""); }} className="min-h-12 rounded-ctl border border-control-edge px-4 text-sm font-medium disabled:opacity-50">{strings.addField}</button></div></>}
      {s === 4 && <div className="max-w-xl space-y-6"><label className="grid max-w-xl gap-2 text-sm font-medium text-fg-2">{strings.nationalityLabel}<select required className={INPUT} value={values.nationality} onChange={(e) => update("nationality", e.target.value)}><option value="">{strings.chooseCountry}</option>{NATIONALITY_COUNTRIES.map((code) => ({ code, name: localizedCountryLabel(code, locale) })).sort((a, b) => a.name.localeCompare(b.name, searchLocale)).map(({ code, name }) => <option key={code} value={code}>{name}</option>)}</select></label><fieldset><legend className="mb-3 text-sm font-medium text-fg-2">{strings.englishLegend}</legend><div className="grid gap-3 sm:grid-cols-2"><Choice selected={values.englishMode === "exam"} onClick={() => update("englishMode", "exam")}>{strings.englishYes}</Choice><Choice selected={values.englishMode === "self"} onClick={() => update("englishMode", "self")}>{strings.englishNo}</Choice></div></fieldset>{values.englishMode === "exam" && <div className="grid gap-5 sm:grid-cols-2">{select("englishExam", strings.examLabel, Object.keys(ENGLISH_EXAMS))}<label className="grid gap-2 text-sm font-medium text-fg-2">{strings.examScoreLabel}<input required className={INPUT} type="number" min={exam.min} max={exam.max} step={exam.step} value={values.englishScore} onChange={(e) => update("englishScore", e.target.value)} inputMode="decimal" /></label></div>}{values.englishMode === "self" && select("englishLevel", strings.selfLevelLabel, ["beginner", "intermediate", "advanced", "fluent"])}</div>}
      {s === 5 && <div className="max-w-xl space-y-5">{select("tuitionBudget", strings.budgetLabel, STUDENT_APPLICATION_TUITION_BUDGETS)}{select("fundingSource", strings.fundingLabel, STUDENT_APPLICATION_FUNDING_SOURCES)}</div>}
      {s === LAST_STEP && <div className="space-y-5"><div className="grid gap-5 sm:grid-cols-2"><label className="grid gap-2 text-sm font-medium text-fg-2">{strings.firstNameLabel}<input required className={INPUT} autoComplete="given-name" maxLength={60} value={values.firstName} onChange={(e) => update("firstName", e.target.value)} /></label><label className="grid gap-2 text-sm font-medium text-fg-2">{strings.lastNameLabel}<input required className={INPUT} autoComplete="family-name" maxLength={60} value={values.lastName} onChange={(e) => update("lastName", e.target.value)} /></label><label className="grid gap-2 text-sm font-medium text-fg-2">{strings.phoneLabel}<input required className={INPUT} type="tel" autoComplete="tel" maxLength={40} placeholder={strings.phonePlaceholder} value={values.phone} onChange={(e) => update("phone", e.target.value)} /></label>{signedInEmail ? isTechnicalStudentEmail(signedInEmail) ? <input name="email" type="hidden" value={signedInEmail} /> : <div className="grid content-start gap-2 text-sm font-medium text-fg-2"><span>{strings.accountEmailLabel}</span><p className="break-all py-3 text-base font-normal text-fg">{signedInEmail}</p><input name="email" type="hidden" value={signedInEmail} /></div> : <label className="grid gap-2 text-sm font-medium text-fg-2">{strings.emailLabel}<input required className={INPUT} name="email" type="email" autoComplete="email" maxLength={254} value={accountEmail} onChange={(event) => setAccountEmail(event.target.value)} /></label>}</div>{signedInEmail ? <input name="password" type="hidden" value="" /> : <label className="grid max-w-xl gap-2 text-sm font-medium text-fg-2">{strings.passwordLabel}<div className="flex gap-2"><input required className={INPUT} name="password" type={showPassword ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={72} aria-describedby="password-hint" /><button type="button" aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)} className="min-h-12 rounded-ctl px-2 text-sm text-accent-text">{showPassword ? strings.hidePassword : strings.showPassword}</button></div><span id="password-hint" className="text-sm font-normal text-fg-2">{strings.passwordHint}</span></label>}<label className="flex cursor-pointer items-start gap-3 border-t border-border pt-5 text-sm leading-6 text-fg-2"><input type="checkbox" required checked={values.consent} onChange={(e) => update("consent", e.target.checked)} className="mt-1 size-5 shrink-0 accent-accent" /><span>{policyLabel}</span></label><label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-fg-2"><input type="checkbox" required checked={aiConsent} onChange={(e) => { setAiConsent(e.target.checked); setError(""); }} className="mt-1 size-5 shrink-0 accent-accent" /><span>{strings.aiConsentLabel}</span></label></div>}
    </div>
  </>;
  return <main className={`min-h-dvh text-fg ${styles.page} ${styles.motion}`} data-testid="public-student-application">
    <header className="mx-auto max-w-3xl px-3 pt-3 sm:px-4 sm:pt-5"><div className="flex items-center justify-between gap-3 rounded-full bg-surface py-2 pl-4 pr-2 shadow-[0_6px_18px_rgb(29_29_27/0.09)] sm:pl-6">
      <Link href="/apply" aria-label={strings.logoAria} className="shrink-0"><EvoLogo width={104} className="[[data-theme=dark]_&]:hidden" /><EvoLogo width={104} onDark className="hidden [[data-theme=dark]_&]:block" /></Link>
      <div className={`flex items-center justify-end gap-2 ${styles.headerTools}`}>
        <ApplyLangSwitcher current={locale} label={strings.languageAria} />
        <ThemeToggle locale={locale} initialTheme={theme} />
        <Link href={signedInEmail ? "/apply/status" : "/login"} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-semibold text-fg hover:bg-surface-2">{signedInEmail ? strings.myApplication : strings.loginShort}</Link>
        {accountDeletionHref ? <a href={accountDeletionHref} className="inline-flex min-h-11 items-center text-sm font-medium text-fg-2 underline-offset-4 hover:underline">{getPortalStrings("accountDeletion", locale).action}</a> : null}
      </div></div>
    </header>
    <div className="mx-auto max-w-3xl px-4 pb-32 pt-8 sm:pt-12">
      {result.status === "pending_confirmation" ? <SignupConfirmationPending initial={result} locale={locale} /> : result.status === "create_unknown" ? <section role="alert" className="rounded-card border border-border bg-surface p-5"><h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold text-fg">{getSignupConfirmationStrings(locale).recoveryTitle}</h1><p className="mt-4">{getSignupConfirmationStrings(locale).create_unknown}</p><div className="mt-4 flex flex-wrap gap-6"><Link href="/login" className="inline-flex min-h-11 items-center text-accent-text underline">{getSignupConfirmationStrings(locale).login}</Link><a href="mailto:evoadmissions@gmail.com" className="inline-flex min-h-11 items-center text-accent-text underline">{getSignupConfirmationStrings(locale).support}</a></div></section> : <>
      <div className="mb-3 flex items-center justify-between gap-4"><span aria-live="polite" className="text-xs font-bold uppercase tracking-[0.08em] text-accent-text">{formatPortalString(strings.stepOf, { step: String(step + 1), total: String(STEP_KEYS.length) })} · {strings[`step.${STEP_KEYS[step]}`]}</span>
      <div role="progressbar" aria-label={strings.progressAria} aria-valuemin={0} aria-valuemax={STEP_KEYS.length} aria-valuenow={step + 1} className="flex w-32 shrink-0 gap-1 sm:w-48">{STEP_KEYS.map((key, i) => <span key={key} className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-border"><span className={`${styles.fill} ${i <= step ? styles.filled : ""}`} /></span>)}</div></div>
      <form ref={form} action={action} onSubmit={submit} onReset={preserveAnswers} >
        <input name="questionnaire" type="hidden" value={JSON.stringify(questionnaire(values))} />
        <input name="expected_revision" type="hidden" value={expectedRevision} />
        <input name="invite" type="hidden" value={invite} />
        <input name="ai_consent" type="hidden" value={aiConsent ? "granted" : ""} />
        {step !== LAST_STEP && <><input name="email" type="hidden" value={signedInEmail ?? ""} /><input name="password" type="hidden" value="" /></>}
        <div className={styles.stage}>
          <div key={step} className={`${travel === "forward" ? styles.enterForward : travel === "back" ? styles.enterBack : styles.enterInitial}`}>
            {renderStep(step, true)}
          </div>
          {leavingStep !== null && <div key={`out-${leavingStep}`} aria-hidden="true" inert className={`${styles.ghost} ${travel === "back" ? styles.ghostBack : styles.ghostForward}`}>
            <fieldset disabled className={styles.ghostFields}>{renderStep(leavingStep, false)}</fieldset>
          </div>}
        </div>
        {(error || serverError) && <p role="alert" className="mt-6 rounded-ctl bg-danger-weak p-3 text-sm leading-6 text-danger">{error || serverError}{!error && result.status === "conflict" && <> <Link href="/login" className="font-medium underline underline-offset-4">{strings.goToLogin}</Link></>}</p>}
        <footer className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface pb-[max(16px,env(safe-area-inset-bottom))] pt-3"><div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-3">{step > 0 && <button type="button" disabled={pending} onClick={() => changeStep(step - 1)} className={`min-h-12 rounded-full px-4 font-semibold text-fg-2 hover:bg-surface-2 ${styles.press}`}>{strings.back}</button>}{(step === 0 || step === 3) && <span className="text-sm font-semibold text-fg-2">{formatPortalString(strings.selectedCount, { count: String(step === 0 ? values.destinationCountries.length : values.studyFields.length) })}</span>}{savedHere && <p role="status" data-testid="application-draft-hint" className="hidden whitespace-nowrap text-xs text-fg-2 lg:block">{strings.draftHint}</p>}</div>
          <button type="submit" disabled={pending || !loaded} className={`min-h-12 rounded-full bg-accent px-7 font-semibold text-on-accent shadow-[0_8px_22px_rgb(215_2_23/0.28)] hover:bg-accent-2 disabled:opacity-60 ${styles.press}`}>{pending ? strings.saving : step === LAST_STEP ? signedInEmail ? strings.submitApplication : strings.createAccount : <>{strings.continueButton} →</>}</button>
        </div></footer>
      </form>
      </>}
    </div>
  </main>;
}
