/**
 * Карточка «Кабинет студента» в деле (решение владельца 03.12.2026, docs/PLAN_CHANGES.md): чистая логика без React.
 * Состояние считается здесь из уже прочитанного — состояние кабинета из базы (343, дата входа с 388), состояние дела и
 * регистрация студента; браузер его не угадывает. По этой функции работают карточка на «Обзоре», значок в шапке дела
 * и тесты. Новых чтений и команд здесь нет.
 */
import type { StudentCaseAccountRefusal, StudentCaseCabinet } from "../../../lib/student-account-contract.ts";
import type { StudentApplication } from "../../../lib/student-application-contract.ts";
import { dayInOrganizationTimezone } from "../../../lib/platform-task-deadline.ts";
import { cabinetWords, type CabinetCardState } from "../../../lib/v3/cabinet-wording.ts";
import { formatQueueDay } from "../queue/due-bucket.ts";
import { caseMomentLabel } from "./case-work-view.ts";

/** Якорь карточки: на него ведёт значок в шапке дела. */
export const CASE_CABINET_ID = "case-cabinet";

export type CabinetCardInput = Readonly<{
  caseState: "pending" | "active" | "closed";
  /**
   * Состояние кабинета из базы (343/388); null — не прочитано: нет права (читают Admin и куратор, который видит дело целиком, 453), просмотр
   * роли или сбой. Поле `lastSignInAt` читать вместе с `state`: пустое — «ни разу», нет поля — «не прочитано».
   */
  cabinet: StudentCaseCabinet | null;
  /** Регистрация студента, связанная с делом (`staff_student_application_for_case_v1`); null — нет или не читается. */
  application: Pick<StudentApplication, "status" | "decisionReason"> | null;
  /** Можно ли решить регистрацию: не просмотр роли и есть доступ к продажам (как у прежней формы решения). */
  canDecide: boolean;
  /** День «сегодня» в организации (`work.today`): подпись даты без года, если год тот же. */
  today: string;
}>;

/** Что предложить сотруднику в карточке: открыть кабинет, выдать новый пароль, решить регистрацию или ничего. */
export type CabinetCardAction = "open" | "reset" | "decide" | null;

export type CabinetCardView = Readonly<{
  state: CabinetCardState;
  /** Слово состояния: значок шапки и заголовок строки карточки («Входил 01.12»). */
  word: string;
  tone: "neutral" | "ok" | "warn";
  /** Строки под словом по порядку: что с кабинетом, последний вход, чем студент входит, причина отказа. */
  lines: readonly string[];
  action: CabinetCardAction;
  /** Подпись кнопки нового пароля («Выдать новый пароль» тому, кто не входил, «Сбросить пароль» — входившему). */
  resetLabel: string | null;
  /** Строка из `lines` с логином или почтой студента: карточка прячет её, пока их показывает блок временного пароля. */
  signIn: string | null;
}>;

/** «01.12» — день последнего входа по времени организации (год показывается, если он не текущий). */
export function cabinetSignInDay(iso: string, today: string): string {
  return formatQueueDay(dayInOrganizationTimezone(new Date(iso)), today);
}

/**
 * Момент входа, на который карточка может опираться: настоящее время (строка), null — «ни разу», undefined — «не
 * прочитано». База даёт null и тому, кого не читает как привязанного (профиль заблокирован, членство не активно, 388):
 * у такого студента пусты и логин, и почта, поэтому «ни разу» — только при логине или почте. Строка, которая не время,
 * тоже «не прочитано»: страница не падает на испорченном ответе.
 */
function signInOf(cabinet: StudentCaseCabinet): string | null | undefined {
  const value = cabinet.lastSignInAt;
  if (typeof value === "string") return Number.isNaN(Date.parse(value)) ? undefined : value;
  return value === null && (cabinet.login !== null || cabinet.email !== null) ? null : undefined;
}

function signInLine(cabinet: StudentCaseCabinet): string | null {
  return cabinet.login ? cabinetWords.lines.login(cabinet.login)
    : cabinet.email ? cabinetWords.lines.email(cabinet.email) : null;
}

function view(
  state: CabinetCardState,
  word: string,
  tone: CabinetCardView["tone"],
  lines: readonly (string | null)[],
  action: CabinetCardAction,
  resetLabel: string | null = null,
  signIn: string | null = null,
): CabinetCardView {
  return Object.freeze({
    state, word, tone, lines: Object.freeze(lines.filter((line): line is string => line !== null)), action, resetLabel, signIn,
  });
}

/**
 * Пять состояний и одно запасное (`CabinetCardState`):
 *
 * - «Кабинета нет» — кабинета у дела нет; действие «Открыть кабинет», а если база отказывает (дело ждёт продажи, ушло
 *   приглашение по почте), вместо формы — причина. У закрытого дела без кабинета действия нет;
 * - «Ждёт решения» — студент сам прислал регистрацию: «Одобрить» и «Отклонить». Студент, привязанный старым приглашением
 *   по почте без такой регистрации, — «Кабинета нет» с пояснением и без кнопок;
 * - «Не входил» — кабинет открыт, дата входа пустая: новый пароль и готовое сообщение;
 * - «Входил 01.12» — кабинет открыт, студент входил: «Сбросить пароль»;
 * - «Закрыт» — дело закрыто, кабинет у него был: без действий, последний вход виден;
 * - «Кабинет открыт» (запасное показание, не шестой статус) — открыт, но даты входа в ответе базы нет или студента база
 *   не читает (заблокирован, неактивен): слова «не входил» и «входил» не говорим; пароль предлагаем, только если студента
 *   видно по логину или почте.
 *
 * null — карточки нет: состояние не прочитано и регистрации, которая ждёт решения, тоже нет.
 */
export function cabinetCardView(input: CabinetCardInput): CabinetCardView | null {
  const { cabinet, application, caseState } = input;
  const rejected = application?.status === "rejected" && application.decisionReason
    ? cabinetWords.lines.rejected(application.decisionReason) : null;
  const registration = application?.status === "pending";

  // Закрытое дело: без действий. Кабинет у него был — «Закрыт» и последний вход, не было — «Кабинета нет».
  if (caseState === "closed") {
    if (cabinet?.state !== "open") {
      return cabinet === null ? null : view("none", cabinetWords.state.none, "neutral", [cabinetWords.lines.closedNoCabinet, rejected], null);
    }
    const signedInAt = signInOf(cabinet);
    return view("closed", cabinetWords.state.closed, "neutral", [
      typeof signedInAt === "string" ? cabinetWords.lines.closedSignedIn(caseMomentLabel(signedInAt, input.today))
        : signedInAt === null ? cabinetWords.lines.closedNeverSignedIn : cabinetWords.lines.closed,
      signInLine(cabinet),
    ], null);
  }

  // Регистрация студента ждёт решения: решают «Одобрить»/«Отклонить». Она главнее состояния кабинета: у регистрации,
  // которая ждёт решения, открытого кабинета по инвариантам базы не бывает.
  if (registration) {
    return view("pending", cabinetWords.state.pending, "warn", [cabinetWords.lines.pending], input.canDecide ? "decide" : null);
  }
  // Студент принял старое приглашение по почте, а регистрации, которая ждёт решения, нет (отклонена или ещё не прислана):
  // кабинета ещё нет, а открыть его база не даёт (у дела уже есть студент) — ждать и нажимать нечего.
  if (cabinet?.state === "bound") {
    return view("none", cabinetWords.state.none, "neutral", [
      application?.status === "rejected" ? cabinetWords.lines.boundRejected(application.decisionReason) : cabinetWords.lines.boundNoRegistration,
    ], null);
  }

  if (cabinet === null) return null;

  if (cabinet.state === "none") {
    // Причина отказа базы вместо формы; `case_has_cabinet` при пустом кабинете не бывает — чужое слово форме не мешает.
    const refusal: StudentCaseAccountRefusal | null = cabinet.refusal === "case_has_cabinet" ? null : cabinet.refusal;
    return view("none", cabinetWords.state.none, "neutral", [
      cabinetWords.lines.none, refusal ? cabinetWords.refusals[refusal] : null, rejected,
    ], refusal ? null : "open");
  }

  // Кабинет открыт: входил ли студент, говорит только дата входа из базы.
  const signedInAt = signInOf(cabinet);
  const signIn = signInLine(cabinet);
  // Студента база не читает (заблокирован, членство не активно): ни «Не входил», ни пароля, который она откажется выдать.
  if (typeof signedInAt !== "string" && cabinet.login === null && cabinet.email === null) {
    return view("open", cabinetWords.state.open, "warn", [cabinetWords.lines.openUnreadable, rejected], null);
  }
  if (typeof signedInAt === "string") {
    return view("signedIn", cabinetWords.signedIn(cabinetSignInDay(signedInAt, input.today)), "ok", [
      cabinetWords.lines.signedIn(caseMomentLabel(signedInAt, input.today)), signIn, rejected,
    ], "reset", cabinetWords.reset.forSignedIn, signIn);
  }
  if (signedInAt === null) {
    return view("never", cabinetWords.state.never, "warn", [
      cabinetWords.lines.never, signIn, rejected,
    ], "reset", cabinetWords.reset.forNeverSignedIn, signIn);
  }
  return view("open", cabinetWords.state.open, "neutral", [
    cabinetWords.lines.open, signIn, rejected,
  ], "reset", cabinetWords.reset.forSignedIn, signIn);
}
