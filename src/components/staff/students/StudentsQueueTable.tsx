import Link from "next/link";

import { Icon } from "@/components/icons";
import type { StudentCaseQueueRow, StudentCaseQueueSort } from "@/lib/platform-student-case-queue-contract";
import { stagePhase } from "@/lib/v3/stages";
import { admissionsPipelineDirectionOfCountry, stageLabel } from "@/lib/admissions-pipeline-steps";
import { caseCountry, caseDegree } from "@/lib/v3/wording";

import { DueWord } from "../blocks/DueWord";
import { PHONE_HIDDEN, RowSelect } from "../queue/Bulk";
import { StageChip, StatusChip, type StatusChipTone } from "../blocks/StatusChip";
import { DIRECTION_LABELS } from "../profile/admissions-view";
import { dueWordOf, queueDue } from "../queue/due-bucket";
import { shortPersonName } from "../queue/person-name";
import { studentsRowSignals, studentsUpdatedDay, type StudentsBand, type StudentsSignal } from "./students-queue-view";

/*
 * Три раскладки строки по ширине своего контейнера (`@container/students`):
 * от 60rem — таблица в одну строку (Э8.11: Студент не уже 14rem · Шаг · Срок
 * не уже 5.25rem · Этап не уже 7.5rem · Куратор не уже 6.5rem · Сигналы не
 * уже 11rem, чтобы чип «2 документа исправить» был целым · ссылка на дело
 * 44 px). Этап и Куратор растут с таблицей долей .9fr: от окна 1366 px
 * «ждёт принятия» стоит под именем куратора одной строкой, от 1440 — и
 * «Готовы к подаче», «Ожидаем решения» в одну строку; на 1280 все колонки,
 * кроме шага, на минимуме, и «ждёт принятия» переносится, как до Э8.11.
 * Минимум и доля, а не ширина по словам: каждая строка — своя сетка, и
 * `fit-content` развёл бы колонки строк. В «Мои» колонки «Куратор» нет — её
 * ширина у шага и сигналов); 36–60rem (рядом открыта панель, узкий
 * ноутбук) — имя и «направление · уровень · этап», под ними шаг одной
 * строкой, под шагом — сигналы (и под сроком: он занимает две строки);
 * срок и куратор — колонками справа; уже —
 * стопка телефона: имя, шаг со сроком справа, куратор, сигналы. Роли таблицы
 * заданы явно: смена display иначе стирает её семантику в части браузеров.
 * Этап в узких раскладках продолжает строку «направление · уровень», а его
 * ячейка остаётся для читалки. Сигналы — короткий словарь: не обрезаются
 * никогда, перенос только между сигналами. Имя — до двух строк во всех
 * раскладках, не многоточие (Э8.11: на 1280 колонка была 163 px).
 */
const WIDE_COLUMNS = "@min-[60rem]/students:grid-cols-[minmax(14rem,1.4fr)_minmax(0,1.5fr)_minmax(5.25rem,.5fr)_minmax(7.5rem,.9fr)_minmax(6.5rem,.9fr)_minmax(11rem,.9fr)_2.75rem] @min-[60rem]/students:[grid-template-areas:'student_step_due_stage_curator_signals_link']";
const WIDE_COLUMNS_MINE = "@min-[60rem]/students:grid-cols-[minmax(14rem,1.4fr)_minmax(0,1.8fr)_minmax(5.25rem,.5fr)_minmax(7.5rem,.9fr)_minmax(11rem,1fr)_2.75rem] @min-[60rem]/students:[grid-template-areas:'student_step_due_stage_signals_link']";
const MID_COLUMNS = "@min-[36rem]/students:grid-cols-[minmax(0,1fr)_6.5rem_minmax(0,11rem)_2.75rem]";
const MID_COLUMNS_MINE = "@min-[36rem]/students:grid-cols-[minmax(0,1fr)_6.5rem_2.75rem]";
const PHONE = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 [grid-template-areas:'student_student'_'step_due'_'curator_curator'_'signals_signals']";
const ROW_GRID = `${PHONE} ${MID_COLUMNS} @min-[36rem]/students:[grid-template-areas:'student_due_curator_link'_'step_due_curator_link'_'signals_signals_curator_link'] ${WIDE_COLUMNS}`;
const ROW_GRID_MINE = `${PHONE} ${MID_COLUMNS_MINE} @min-[36rem]/students:[grid-template-areas:'student_due_link'_'step_due_link'_'signals_signals_link'] ${WIDE_COLUMNS_MINE}`;
/**
 * Шапка колонок — те же дорожки и зазоры, что у строк, и видна от 30rem (и
 * рядом с панелью на 1280): открытая панель не сдвигает первую строку. Уже
 * 60rem шаг, этап и сигналы стоят в колонке студента, уже 36rem — и куратор:
 * их заголовки остаются для читалки. В стопке «Срок» — справа, над сроком.
 */
const HEAD_GRID = `grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 ${MID_COLUMNS} ${WIDE_COLUMNS}`;
const HEAD_GRID_MINE = `grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 ${MID_COLUMNS_MINE} ${WIDE_COLUMNS_MINE}`;
/**
 * Пустая таблица шагов: ни у одной строки нет ни шага, ни сигнала (и сортировка
 * не по обновлению) — колонки «Следующий шаг», «Срок» и «Сигналы» были бы
 * пустыми во всю высоту списка. Тогда остаются студент, этап и куратор; о
 * шагах говорит группа «Без следующего шага». Как только у одной строки
 * появляется шаг или сигнал, возвращается полная таблица.
 */
const WIDE_BARE = "@min-[60rem]/students:grid-cols-[minmax(14rem,2fr)_minmax(7.5rem,1fr)_minmax(6.5rem,1fr)_2.75rem] @min-[60rem]/students:[grid-template-areas:'student_stage_curator_link']";
const WIDE_BARE_MINE = "@min-[60rem]/students:grid-cols-[minmax(14rem,2fr)_minmax(7.5rem,1fr)_2.75rem] @min-[60rem]/students:[grid-template-areas:'student_stage_link']";
const MID_BARE = "@min-[36rem]/students:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_2.75rem]";
const MID_BARE_MINE = "@min-[36rem]/students:grid-cols-[minmax(0,1fr)_2.75rem]";
const ROW_GRID_BARE = `${PHONE} ${MID_BARE} @min-[36rem]/students:[grid-template-areas:'student_curator_link'] ${WIDE_BARE}`;
const ROW_GRID_BARE_MINE = `${PHONE} ${MID_BARE_MINE} @min-[36rem]/students:[grid-template-areas:'student_link'] ${WIDE_BARE_MINE}`;
const HEAD_GRID_BARE = `grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 ${MID_BARE} ${WIDE_BARE}`;
const HEAD_GRID_BARE_MINE = `grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 ${MID_BARE_MINE} ${WIDE_BARE_MINE}`;
/** Колонка шапки: постоянный `id` решает раскладку, `label` — только подпись. */
type StudentsColumnId = "student" | "step" | "due" | "stage" | "curator" | "signals" | "case";
type StudentsColumn = Readonly<{ id: Exclude<StudentsColumnId, "case">; label: string }>;
const COLUMNS: readonly StudentsColumn[] = [
  { id: "student", label: "Студент" },
  { id: "step", label: "Следующий шаг" },
  { id: "due", label: "Срок" },
  { id: "stage", label: "Этап" },
  { id: "curator", label: "Куратор" },
  { id: "signals", label: "Сигналы" },
];
const BARE_HIDDEN_COLUMNS: ReadonlySet<StudentsColumnId> = new Set(["step", "due", "signals"]);
function headClass(id: StudentsColumnId): string {
  if (id === "step" || id === "stage" || id === "signals") return `${HEAD} @max-[60rem]/students:sr-only`;
  if (id === "due") return `${HEAD} @max-[36rem]/students:justify-end @max-[36rem]/students:px-3`;
  if (id === "curator" || id === "case") return `${HEAD} @max-[36rem]/students:sr-only`;
  return HEAD;
}
/** Ячейка: от 60rem у каждой 4 px сверху и снизу — строка с шагом в одну строку занимает 44 px. */
const CELL = "min-w-0 px-3 @min-[36rem]/students:px-2 @min-[60rem]/students:py-1";
const HEAD = "flex h-8 items-center px-2 text-start t-caption text-fg-2 first:ps-3";
/** Даты строки — срок шага и день обновления — JetBrains Mono с табличными цифрами. */
const DATE = "font-mono tabular-nums";
/** Сигнал — чип со словом (Э1.3). */
const CHIP_TONE: Readonly<Record<StudentsSignal["tone"], StatusChipTone>> = { danger: "danger", warn: "warn", muted: "neutral" };

/**
 * Колонка выбора для массовых действий (Э7); у дела без подходящего действия —
 * пустое место. На телефоне отметок нет, пока не нажато «Выбрать» (`revealed`).
 */
export type StudentsRowSelect = Readonly<{ available: boolean; checked: boolean; onToggle: () => void; revealed: boolean }>;

export type StudentsRowLinks = Readonly<{
  /** Та же очередь с открытой строкой (`?open=`). */
  open: string;
  /** Student 360 на «Обзоре» с возвратом в эту очередь. */
  case: string;
}>;

/**
 * Строка под именем: направление дела, а без него страна; затем ступень. Страна и ступень — словами `wording.ts`
 * (в базе бывает код `CN` и ключ `bachelor`); непереводимое значение не рисуется, «Страна не указана» — только
 * когда страны нет совсем. Одна склейка на очередь, панель студента и запасной список.
 */
export function studentsRowMeta(row: Partial<Pick<StudentCaseQueueRow, "admissionsDirection">> & Pick<StudentCaseQueueRow, "targetCountry" | "targetDegree">): string {
  const direction = row.admissionsDirection
    ? DIRECTION_LABELS[row.admissionsDirection]
    : row.targetCountry?.trim() ? caseCountry(row.targetCountry) : "Страна не указана";
  return [direction, caseDegree(row.targetDegree)].filter(Boolean).join(" · ");
}

/**
 * «Срок»: дата шага и слово. При сортировке по обновлению второе место
 * занимает день изменения дела («обн. 22.09») — строки стоят по нему, и он
 * должен быть виден; просроченный шаг тогда назван в сигналах.
 */
function DueCell({ row, now, today, sort, hidden = false, inBand = false }: Readonly<{
  row: StudentCaseQueueRow; now: Date; today: string; sort: StudentCaseQueueSort; hidden?: boolean;
  /** Строка стоит в группе «Без срока»: слова «без срока» говорит её заголовок. */
  inBand?: boolean;
}>) {
  // Шаг ведётся только у дела в работе: у закрытого и ожидающего начала дата без «прошёл».
  const due = row.nextAction && row.nextActionDueOn ? queueDue({ dueOn: row.nextActionDueOn, dueAt: null }, now, row.state === "active") : null;
  const updated = sort === "updated" ? studentsUpdatedDay(row.updatedAt, today) : null;
  const caption = updated ? null : due?.caption ?? null;
  // Слово срока — блок `DueWord` (Э1.3); у закрытого и ожидающего — подпись «срок».
  const dueWord = due && !updated ? dueWordOf({ dueOn: row.nextActionDueOn, dueAt: null }, now, row.state === "active") : null;
  return (
    <td role="cell" className={`${CELL} [grid-area:due] self-start text-end t-body-compact @min-[36rem]/students:text-start${hidden ? " hidden" : ""}`}>
      {due ? <>
        <time dateTime={due.dateTime} className={`${DATE} @min-[36rem]/students:block @min-[36rem]/students:leading-5 text-fg`}>{due.text}</time>
        {dueWord ? <span className="ms-1.5 @min-[36rem]/students:ms-0 @min-[36rem]/students:block"><DueWord view={dueWord} /></span>
          : caption ? <span className="ms-1.5 t-meta @min-[36rem]/students:ms-0 @min-[36rem]/students:block text-fg-3">{caption}</span> : null}
      </> : row.nextAction ? <span className={inBand ? "sr-only" : "t-meta text-fg-3 @min-[36rem]/students:block @min-[36rem]/students:leading-5"}>без срока</span>
        : <span className="sr-only">Нет</span>}
      {updated ? (
        <span className="ms-1.5 t-meta text-fg-3 @min-[36rem]/students:ms-0 @min-[36rem]/students:block">
          обн. <time dateTime={updated.dateTime} className={DATE}>{updated.text}</time>
        </span>
      ) : null}
    </td>
  );
}

function CuratorCell({ row }: Readonly<{ row: StudentCaseQueueRow }>) {
  const awaiting = row.attentionFlags.includes("awaiting_ack");
  const needsCurator = row.attentionFlags.includes("needs_curator");
  // Своё дело — «Вы». В узкой колонке — «Имя Ф.», полное имя — в подсказке и в панели.
  const full = row.currentCuratorDisplayName ?? "Куратор без имени";
  const quietOnPhone = row.isMine && !awaiting;
  return (
    <td role="cell" className={`${CELL} [grid-area:curator] self-start t-body-compact ${quietOnPhone ? "@max-[36rem]/students:sr-only" : ""}`}>
      <span className="@min-[36rem]/students:hidden text-fg-2">Куратор: </span>
      {row.currentCuratorMembershipId ? (
        <span className="text-fg @min-[36rem]/students:block @min-[36rem]/students:truncate" title={full}>
          {row.isMine ? "Вы" : <>
            <span aria-hidden="true" className="@max-[36rem]/students:hidden">{shortPersonName(full)}</span>
            <span className="@min-[36rem]/students:sr-only">{full}</span>
          </>}
        </span>
      ) : needsCurator ? <span className="font-medium text-danger">нужен куратор</span>
        : <span className="text-fg-3">не назначен</span>}
      {awaiting ? <>
        <span aria-hidden="true" className="@min-[36rem]/students:hidden"> · </span>
        <span className="font-medium text-warn @min-[36rem]/students:block">ждёт принятия</span>
      </> : null}
    </td>
  );
}

function SignalsCell({ signals, hidden = false }: Readonly<{ signals: readonly StudentsSignal[]; hidden?: boolean }>) {
  return (
    <td role="cell" className={`${CELL} [grid-area:signals] self-start t-body-compact @min-[36rem]/students:ps-3 @min-[60rem]/students:ps-2 ${hidden ? "hidden" : signals.length ? "" : "@max-[60rem]/students:sr-only"}`}>
      {signals.length ? (
        // Сигнал — чип со словом; перенос только между чипами.
        <span className="inline-flex max-w-full flex-wrap gap-1">
          {signals.map((signal) => <StatusChip key={signal.key} label={signal.text} tone={CHIP_TONE[signal.tone]} />)}
        </span>
      ) : <span className="sr-only">Нет</span>}
    </td>
  );
}

export function StudentsQueueRow({
  row,
  now,
  today,
  sort,
  curatorColumn,
  selected,
  links,
  select = null,
  bare = false,
  stepInBand = false,
  dueInBand = false,
}: Readonly<{
  row: StudentCaseQueueRow;
  /** Полдень сегодняшнего дня Бишкека из чтения 241 (`bishkekNoon`). */
  now: Date;
  /** Сегодня в Бишкеке из чтения 241. */
  today: string;
  sort: StudentCaseQueueSort;
  /** false — вид «Мои»: колонки «Куратор» нет, её исключения — в сигналах. */
  curatorColumn: boolean;
  selected: boolean;
  links: StudentsRowLinks;
  /** Отметка строки для массовых действий; null — их нет. */
  select?: StudentsRowSelect | null;
  /** Таблица без колонок шага, срока и сигналов (см. `WIDE_BARE`). */
  bare?: boolean;
  /** Строка стоит в группе «Без следующего шага»: слова «Шаг не задан» говорит её заголовок. */
  stepInBand?: boolean;
  /** Строка стоит в группе «Без срока»: «без срока» в каждой строке только повторяло бы заголовок. */
  dueInBand?: boolean;
}>) {
  // Э1.3–Э1.4: этап — точка фазы и слово, срок словом, сигналы — чипы.
  // Куратор остаётся «Имя Ф.»: круг инициалов в узкой колонке обрезал бы имя
  // (снимок 1280), а в «Быстром просмотре» он стоит рядом с полным именем.
  const meta = studentsRowMeta(row);
  // Неизвестный этап не показывается ключом базы (CLAUDE.md): слова нет — ячейка пустая. Слово — с доски направления дела.
  const direction = admissionsPipelineDirectionOfCountry(row.targetCountry);
  const stage = stageLabel(row.pipelineStage, direction);
  // Шаг ведётся только у дела в работе: у закрытого или вернувшегося в ожидание
  // «Шаг просрочен» был бы ложной тревогой (сохранённый шаг там не правится).
  const signals = studentsRowSignals(row, { curatorWords: !curatorColumn, overdueStep: sort === "updated" && row.state === "active" });
  const phoneHidden = select !== null && !select.revealed;
  const name = <>
    {/* Вся строка открывает «Быстрый просмотр»: ссылка — имя, её область — строка. */}
    <Link
      href={links.open}
      scroll={false}
      data-queue-open=""
      aria-current={selected ? "true" : undefined}
      title={row.studentDisplayName}
      className="line-clamp-2 break-words t-item text-fg before:absolute before:inset-0 before:content-[''] hover:underline"
    >
      {row.studentDisplayName}
    </Link>
    <span className="block truncate t-meta text-fg-2" title={meta}>
      {meta}
      {stage ? <span aria-hidden="true" className="@min-[60rem]/students:hidden"> · {stage}</span> : null}
    </span>
  </>;
  return (
    <tr
      role="row"
      data-queue-row={row.studentCaseId}
      data-testid="v3-student-case-row"
      data-access="full"
      data-student-case-id={row.studentCaseId}
      data-band={row.dueBand}
      data-selected={select?.checked ? "" : undefined}
      className={`v3-queue-row relative ${bare ? (curatorColumn ? ROW_GRID_BARE : ROW_GRID_BARE_MINE) : curatorColumn ? ROW_GRID : ROW_GRID_MINE} scroll-mt-9 py-2 shadow-[inset_0_-1px_0_var(--border)] @min-[30rem]/students:scroll-mt-[4.25rem] @min-[36rem]/students:py-1.5 @min-[60rem]/students:py-0 ${selected || select?.checked ? "bg-surface-2" : "hover:bg-surface has-[[data-queue-open]:focus-visible]:bg-surface"}`}
    >
      <th role="rowheader" scope="row" className={`${CELL} [grid-area:student] text-start font-normal ${select ? `flex items-start gap-1 ps-0 ${phoneHidden ? "max-sm:ps-3 " : ""}@min-[36rem]/students:ps-0` : "@min-[36rem]/students:ps-3"}`}>
        {/* Отметка для массовых действий (Э7) — слева от имени, над ссылкой строки. */}
        {select ? <>
          {select.available
            ? <RowSelect label={row.studentDisplayName} checked={select.checked} onToggle={select.onToggle} phoneHidden={phoneHidden} />
            : <span aria-hidden="true" className={`size-11 shrink-0${phoneHidden ? ` ${PHONE_HIDDEN}` : ""}`} />}
          <span className="min-w-0 flex-1 self-center">{name}</span>
        </> : name}
      </th>
      <td role="cell" className={`${CELL} [grid-area:step] t-body-compact @min-[36rem]/students:ps-3 @min-[60rem]/students:ps-2${bare ? " hidden" : ""}`}>
        {row.nextAction
          ? <span className="line-clamp-2 break-words text-fg @min-[36rem]/students:line-clamp-1 @min-[60rem]/students:line-clamp-2" title={row.nextAction}>{row.nextAction}</span>
          // Шаг ведётся только у дела в работе, а у стоящего в группе «Без следующего шага» об этом
          // уже сказал её заголовок: слово в каждой строке только повторяло бы его.
          : row.state !== "active" || stepInBand ? <span className="sr-only">Шаг не задан</span>
            : <span className="text-fg-3">Шаг не задан</span>}
      </td>
      <DueCell row={row} now={now} today={today} sort={sort} hidden={bare} inBand={dueInBand} />
      <td role="cell" className={`${CELL} t-body-compact text-fg sr-only @min-[60rem]/students:not-sr-only @min-[60rem]/students:[grid-area:stage]`}>
        <StageChip label={stage} phase={stagePhase("admissions", row.pipelineStage, direction)} />
      </td>
      {curatorColumn ? <CuratorCell row={row} /> : null}
      <SignalsCell signals={signals} hidden={bare} />
      <td role="cell" className="hidden [grid-area:link] @min-[36rem]/students:flex @min-[36rem]/students:items-center @min-[36rem]/students:justify-center">
        <Link
          href={links.case}
          data-queue-full=""
          aria-label={`Открыть дело: ${row.studentDisplayName}`}
          title="Открыть дело"
          className="relative z-10 grid size-11 place-items-center rounded-nav text-fg-3 hover:bg-surface-2 hover:text-fg"
        >
          <Icon name="arrow-right" size={18} />
        </Link>
      </td>
    </tr>
  );
}

/**
 * Тело очереди «Студентов»: одна семантическая таблица, шапка колонок и
 * липкие заголовки групп по сроку на волосяных линиях, без карточек.
 * Заголовок группы непрозрачен во всю высоту, волосяная линия — его
 * собственная граница: строка, уходящая под него, не просвечивает.
 */
export function StudentsQueueTable({
  bands,
  caption,
  hint,
  now,
  today,
  sort,
  curatorColumn,
  selectedKey,
  links,
  select = null,
}: Readonly<{
  bands: readonly StudentsBand<StudentCaseQueueRow>[];
  caption: string;
  /** Подсказка у группы «Без следующего шага» (добавить шаг может редактор). */
  hint: string | null;
  now: Date;
  today: string;
  sort: StudentCaseQueueSort;
  /** false — вид «Мои»: в каждой строке было бы «Вы». */
  curatorColumn: boolean;
  selectedKey: string | null;
  links: (row: StudentCaseQueueRow) => StudentsRowLinks;
  /** Отметка строки для массовых действий (Э7); null — колонки нет. */
  select?: ((row: StudentCaseQueueRow) => StudentsRowSelect) | null;
}>) {
  const columns = curatorColumn ? COLUMNS : COLUMNS.filter((column) => column.id !== "curator");
  // Срок строки без шага пуст, если только список не по обновлению («обн. ДД.ММ»); при другой
  // сортировке «Шаг просрочен» не сигнал, поэтому `overdueStep` здесь всегда false.
  const bare = sort !== "updated" && bands.every((band) => band.rows.every((row) => !row.nextAction
    && studentsRowSignals(row, { curatorWords: !curatorColumn }).length === 0));
  return (
    <table role="table" className="block w-full" data-testid="v3-student-case-table">
      <caption className="sr-only">{caption}</caption>
      <thead role="rowgroup" className="sr-only @min-[30rem]/students:not-sr-only @min-[30rem]/students:sticky @min-[30rem]/students:top-0 @min-[30rem]/students:z-30 @min-[30rem]/students:block @min-[30rem]/students:bg-bg">
        <tr role="row" className={`${bare ? (curatorColumn ? HEAD_GRID_BARE : HEAD_GRID_BARE_MINE) : curatorColumn ? HEAD_GRID : HEAD_GRID_MINE} shadow-[inset_0_-1px_0_var(--border)]`}>
          {columns.filter((column) => !bare || !BARE_HIDDEN_COLUMNS.has(column.id)).map((column) => (
            <th key={column.id} role="columnheader" scope="col" className={headClass(column.id)}>{column.label}</th>
          ))}
          <th role="columnheader" scope="col" className={headClass("case")}><span className="sr-only">Дело</span></th>
        </tr>
      </thead>
      {bands.map((band) => {
        const headingId = `students-band-${band.key}`;
        return (
          <tbody key={band.key} role="rowgroup" aria-labelledby={band.label ? headingId : undefined} className="block">
            {band.label ? (
              <tr role="row" className="v3-sticky-band sticky top-0 z-20 block bg-bg @min-[30rem]/students:top-8">
                <th role="rowheader" scope="rowgroup" colSpan={7} id={headingId} className={`flex flex-wrap items-baseline gap-x-1.5 border-b border-border bg-bg py-1.5 ps-3 text-start t-item${select ? " max-sm:pe-24" : ""}`}>
                  <span className={band.tone === "danger" ? "text-danger" : band.tone === "warn" ? "text-warn" : "text-fg"}>{band.label}</span>
                  {band.count !== null ? <span className="font-normal tabular-nums text-fg-3">· {band.count}</span> : null}
                  {band.key === "no_step" && hint ? <span className="t-meta font-normal text-fg-2">— {hint}</span> : null}
                </th>
              </tr>
            ) : null}
            {band.rows.map((row) => (
              <StudentsQueueRow
                key={row.studentCaseId}
                row={row}
                now={now}
                today={today}
                sort={sort}
                curatorColumn={curatorColumn}
                selected={row.studentCaseId === selectedKey}
                links={links(row)}
                select={select ? select(row) : null}
                bare={bare}
                stepInBand={band.key === "no_step" && band.label !== null}
                dueInBand={band.key === "undated" && band.label !== null}
              />
            ))}
          </tbody>
        );
      })}
    </table>
  );
}
