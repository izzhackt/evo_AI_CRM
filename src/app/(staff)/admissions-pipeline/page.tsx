import { notFound, redirect } from "next/navigation";

import { AdmissionsPipelineNextLazy } from "@/components/staff/admissions-pipeline-next/AdmissionsPipelineNextLazy";
import { AddStudent } from "@/components/staff/admissions/AddStudent";
import { BoardInstantSearch, LiveFilterPanel } from "@/components/staff/board/BoardInstantSearch";
import type { LinkFilterMenu } from "@/components/staff/list-next/link-filters-model";
import { isStaffPreview, staffHasPermission } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { admissionsPipelineDirectionOfCountry, completedColumnLabel } from "@/lib/admissions-pipeline-steps";
import { readAdmissionsCompletedCases, readAdmissionsPipelineBoard } from "@/lib/platform-admissions-pipeline";
import { PLATFORM_APPLICATION_COUNTRIES } from "@/lib/platform-application-contract";
import { listStudentPortalActiveCurators } from "@/lib/server/student-portal-curator-options";
import { readAdmissionsDirectCuratorOptions } from "@/lib/v3/admissions-direct-student-source";
import {
  admissionsPipelineAllCountriesParam,
  admissionsPipelineCountry,
  admissionsPipelineCountryGroup,
  admissionsPipelineReadFilter,
  admissionsPipelineDefaultCountry,
  admissionsPipelineUrlCountry,
  parseAdmissionsPipelineCountry,
  type AdmissionsPipelineCountryParam,
} from "@/lib/v3/admissions-pipeline-country";
import { readStaffOwnDirections } from "@/lib/v3/staff-own-directions-source";
import {
  NO_BOARD_FILTERS,
  admissionsBoardFilterChoices,
  boardFilterParams,
  boardFactsFiltersActive,
  boardFiltersActive,
  filterAdmissionsBoard,
  parseAdmissionsBoardFilterState,
  type AdmissionsBoardFilterState,
  type BoardFilterChoice,
} from "@/lib/v3/admissions-board-filters";
import { readAdmissionsBoardFacts, readCaseTagOptions } from "@/lib/v3/case-tags-source";
import { country as countryLabel } from "@/lib/v3/wording";
import { staffDirectionLabel, studyCountryDirection } from "@/lib/study-countries";

export const dynamic = "force-dynamic";
export const metadata = { title: "Воронка поступления" };

/**
 * Query-string state, same contract style as /pipeline
 * (src/app/(staff)/pipeline/page.tsx's parseBoardQuery/boardHref): the board
 * and its filters live entirely in the URL, so returning from
 * a case preserves them without any client-side storage.
 *
 * 15.12.2026, решение владельца: доска одна, без вкладок «Поступление» и «Виза и выезд». Прежний адрес `?tab=admission`
 * или `?tab=visa` (закладки, «Назад» из дела) открывает ту же доску без этого параметра.
 */
type SearchParams = Readonly<{
  /** Прежняя вкладка доски: принимается только для перенаправления на доску без неё. */
  tab?: string | string[];
  q?: string | string[];
  country?: string | string[];
  curator?: string | string[];
  view?: string | string[];
  /** Этап, открытый на телефоне (Э8.11); чужой или неизвестный — не учитывается. */
  stage?: string | string[];
  /** Фильтры 04.12.2026 (`admissions-board-filters.ts`): теги (несколько), набор, задачи, Портал (`cabinet`). */
  tag?: string | string[];
  intake?: string | string[];
  tasks?: string | string[];
  cabinet?: string | string[];
}>;

/** Состояние адреса; `country` — значение параметра `country=` (код, `all` или нет), а не страна, по которой читается доска. */
type BoardQuery = Readonly<{
  q: string | null;
  country: string | null;
  curator: string | null;
  filters: AdmissionsBoardFilterState;
}>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARACTER_PATTERN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const MAX_QUERY_LENGTH = 200;

export default async function AdmissionsPipelinePart({
  searchParams,
}: Readonly<{ searchParams: Promise<SearchParams> }>) {
  const [params, actor] = await Promise.all([
    searchParams,
    requireV3PageActor("/admissions-pipeline"),
  ]);
  const view = singleValue(params.view);
  if (view !== undefined && view !== "documents" && view !== "packages") notFound();
  // Прежние подстраницы доски (`?view=documents|packages`) убраны: доска — одна страница.
  if (view !== undefined) redirect("/admissions-pipeline");
  const tab = singleValue(params.tab);
  if (tab !== undefined && tab !== "" && tab !== "admission" && tab !== "visa") notFound();
  if (tab !== undefined) redirect(withoutTab(params));
  const parsed = parseBoardQuery(params);
  // 04.12.2026, решение владельца: без `country=` доска открывается со страной куратора (направление в его карточке),
  // явный выбор в адресе главнее. Направления читаются, только когда страны в адресе нет.
  const defaultCountry = parsed.countryParam.kind === "absent"
    ? admissionsPipelineDefaultCountry(await readStaffOwnDirections(actor))
    : null;
  const country = admissionsPipelineCountry(parsed.countryParam, defaultCountry);
  const query: BoardQuery = { ...parsed.query, country: admissionsPipelineUrlCountry(parsed.countryParam, defaultCountry) };
  // «Добавить студента» (миграция 281): у держателей `case.create.direct` вне
  // просмотра роли. Назначающий кураторов (`case.curator.assign`) выбирает
  // куратора или оставляет дело ждать его; куратор заводит студента себе.
  const canAddStudent = !isStaffPreview(actor) && staffHasPermission(actor, "case.create.direct");
  const assignsCurators = !isStaffPreview(actor) && staffHasPermission(actor, "case.curator.assign");

  // Поиск (04.12.2026) отбирает карточки на клиенте при наборе (`src/lib/search-match.ts`), поэтому доска читается без
  // запроса. Только если дел больше предела чтения (400), запрос из адреса отбирает и сервер, чтобы нужное дело не потерялось.
  // Раздел «Европа» (17.12.2026) читается по направлению дела, страна — по стране дела.
  const readFilter = admissionsPipelineReadFilter(country);
  const readBoard = async () => {
    const all = await readAdmissionsPipelineBoard(actor, { ...readFilter, curatorMembershipId: query.curator, query: null });
    return all.truncated && query.q !== null
      ? readAdmissionsPipelineBoard(actor, { ...readFilter, curatorMembershipId: query.curator, query: query.q })
      : all;
  };
  // «Успешно завершённые» (26.12.2026): колонка есть на доске, чей файл её называет; читается теми же фильтрами.
  const completedLabel = completedColumnLabel(admissionsPipelineDirectionOfCountry(country));
  const readCompleted = async () => {
    if (completedLabel === null) return null;
    const all = await readAdmissionsCompletedCases(actor, { ...readFilter, curatorMembershipId: query.curator, query: null });
    return all.truncated && query.q !== null
      ? readAdmissionsCompletedCases(actor, { ...readFilter, curatorMembershipId: query.curator, query: query.q })
      : all;
  };
  const [boardResult, curatorsResult, addCuratorsResult, tagOptionsResult, completedResult] = await Promise.allSettled([
    readBoard(),
    // Same gate as /profile: who assigns curators (the Admin and
    // `case.curator.assign`, migration 248) reads their names; a curator
    // never issues a call that always fails.
    !isStaffPreview(actor) && staffHasPermission(actor, "case.curator.assign")
      ? listStudentPortalActiveCurators(actor)
      : Promise.resolve([]),
    // «Куратор» в «Добавить студента»: только те, кого актёр может назначить
    // (правило области команды 281), и можно ли оставить дело без куратора.
    canAddStudent && assignsCurators ? readAdmissionsDirectCuratorOptions(actor) : Promise.resolve(null),
    // Теги организации для меню «Тег» (397); сбой — меню нет.
    readCaseTagOptions(actor),
    readCompleted(),
  ]);
  const board = boardResult.status === "fulfilled" ? boardResult.value : null;
  const completed = completedResult.status === "fulfilled" ? completedResult.value : null;
  // Теги, открытые задачи и Портал дел доски и колонки завершённых (397): теги — на карточках, остальное — для фильтров.
  const [boardFacts, completedFacts] = await Promise.all([
    board ? readAdmissionsBoardFacts(actor, board.rows.map((row) => row.studentCaseId)) : new Map(),
    completed ? readAdmissionsBoardFacts(actor, completed.rows.map((row) => row.studentCaseId)) : new Map(),
  ]);
  const facts = boardFacts === null || completedFacts === null ? null : new Map([...boardFacts, ...completedFacts]);
  // Сведения не прочитались, а фильтр по ним выбран: фильтр не применяется, и это сказано, а не выдано за «ничего не найдено».
  const factsMissing = facts === null && boardFactsFiltersActive(query.filters);
  const rows = board ? filterAdmissionsBoard(board.rows, facts, query.filters) : [];
  const choices = admissionsBoardFilterChoices({
    filters: query.filters, rows: board?.rows ?? [], facts,
    tagOptions: tagOptionsResult.status === "fulfilled" ? tagOptionsResult.value : [],
  });
  const asOptions = (list: readonly BoardFilterChoice[]) =>
    list.map((choice) => ({ key: choice.key, label: choice.label, selected: choice.selected, href: boardHref({ ...query, filters: choice.filters }) }));
  const curatorOptions = curatorsResult.status === "fulfilled" ? curatorsResult.value : [];

  // Страна сотрудника по умолчанию — не фильтр: «Сбросить» нужен, только когда страну выбрали в адресе.
  const filtersActive = query.q !== null || parsed.countryParam.kind !== "absent" || query.curator !== null || boardFiltersActive(query.filters);

  // Чтение списка не удалось: прежний список кураторов организации; базу это
  // не обходит, а отказ говорит, кого выбрать.
  const addCurators = addCuratorsResult.status === "fulfilled" && addCuratorsResult.value !== null
    ? addCuratorsResult.value
    : { options: curatorOptions, withoutCurator: true };
  const addStudent = canAddStudent ? (
    <AddStudent
      curator={assignsCurators
        ? { kind: "choose", options: addCurators.options, withoutCurator: addCurators.withoutCurator }
        : { kind: "self", membershipId: actor.membershipId }}
    />
  ) : null;

  // 25.11.2026: «Страна» и «Куратор» — в панели «Фильтры», как на «Студентах» и в «Воронке продаж», вместо двух выпадающих
  // списков в строке. Адреса прежние (`country`, `curator`): фильтр по стране набора дела (`target_country`), список стран — тот
  // же. 27.11.2026, решение владельца: поле называется «Страна» (в нём шесть стран), а не «Направление», как у списка «Студентов».
  const countryChoices = [
    {
      key: "all", label: "Все страны", selected: country === null,
      href: boardHref({ ...query, country: admissionsPipelineAllCountriesParam(parsed.countryParam, defaultCountry) }),
    },
    // 17.12.2026, решение владельца: «Европа» — раздел. Пункт «Европа» отбирает все её страны, под ним — каждая страна.
    ...PLATFORM_APPLICATION_COUNTRIES.flatMap((code) => {
      const group = admissionsPipelineCountryGroup(studyCountryDirection(code));
      const option = {
        key: code,
        label: countryLabel(code) ?? code,
        href: boardHref({ ...query, country: code }),
        selected: country === code,
        nested: group !== null,
      };
      const groupFirst = group !== null && PLATFORM_APPLICATION_COUNTRIES.find((other) => studyCountryDirection(other) === group) === code;
      return groupFirst
        ? [{ key: group, label: staffDirectionLabel(group) ?? group, href: boardHref({ ...query, country: group }), selected: country === group }, option]
        : [option];
    }),
  ];
  const curatorChoices = [
    { key: "all", label: "Все кураторы", href: boardHref({ ...query, curator: null }), selected: query.curator === null },
    ...curatorOptions.map((option) => ({
      key: option.membershipId,
      label: option.displayName,
      href: boardHref({ ...query, curator: option.membershipId }),
      selected: query.curator === option.membershipId,
    })),
    ...(query.curator !== null && !curatorOptions.some((option) => option.membershipId === query.curator)
      ? [{ key: query.curator, label: "Выбранный куратор", href: boardHref(query), selected: true }]
      : []),
  ];
  const filterMenus: readonly LinkFilterMenu[] = [
    { key: "country", label: "Страна", valueLabel: null, options: countryChoices },
    ...(curatorOptions.length > 0 || query.curator !== null ? [{ key: "curator", label: "Куратор", valueLabel: null, options: curatorChoices }] : []),
    ...(choices.tags.length > 0 ? [{ key: "tag", label: "Тег", valueLabel: null, options: asOptions(choices.tags) }] : []),
    ...(choices.intake.length > 0 ? [{ key: "intake", label: "Набор", valueLabel: null, options: asOptions(choices.intake) }] : []),
    { key: "tasks", label: "Задачи", valueLabel: null, options: asOptions(choices.tasks) },
    ...(choices.cabinet.length > 0 ? [{ key: "cabinet", label: "Портал", valueLabel: null, options: asOptions(choices.cabinet) }] : []),
  ];

  const search = (
    <BoardInstantSearch
      key={boardHref(query)}
      action="/admissions-pipeline"
      serverSubmit={(board?.truncated ?? false) || (completed?.truncated ?? false)}
      defaultValue={query.q ?? ""}
      maxLength={MAX_QUERY_LENGTH}
      label="Поиск по воронке"
      placeholder="Студент, куратор, страна, вуз"
      hidden={
        <>
          {query.country !== null ? <input type="hidden" name="country" value={query.country} /> : null}
          {query.curator !== null ? <input type="hidden" name="curator" value={query.curator} /> : null}
          {boardFilterParams(query.filters).map(([name, value]) => <input key={`${name}:${value}`} type="hidden" name={name} value={value} />)}
        </>
      }
    />
  );
  const resetHref = boardHref({ q: null, country: null, curator: null, filters: NO_BOARD_FILTERS });
  const filters = <LiveFilterPanel menus={filterMenus} resetHref={filtersActive ? resetHref : null} />;

  // Колонки-карточки всех шагов страны в одном ряду с перетаскиванием (`@dnd-kit/core`) и строка инструментов.
  return (
    <AdmissionsPipelineNextLazy
      actions={addStudent}
      countryTitle={country === null ? null
        : admissionsPipelineCountryGroup(country) !== null ? staffDirectionLabel(country) : countryLabel(country)}
      toolbar={(
        <div className="flex flex-wrap items-center gap-2 @2xl:gap-3">
          {search}{filters}
          {factsMissing ? (
            <p role="status" className="basis-full t-meta text-fg-2" data-testid="v3-admissions-facts-missing">
              Не удалось прочитать теги, задачи и вход в Портал — фильтры по ним сейчас не применены.
            </p>
          ) : null}
        </div>
      )}
      rows={rows}
      completed={completedLabel === null ? null : {
        label: completedLabel,
        rows: completed ? filterAdmissionsBoard(completed.rows, facts, query.filters) : [],
        unavailable: completedResult.status === "rejected",
        truncated: completed?.truncated ?? false,
        // Подсказка меню карточки; завершать или нет — решает сервер.
        canComplete: staffHasPermission(actor, "case.lifecycle.change") && !isStaffPreview(actor),
      }}
      truncated={board?.truncated ?? false}
      boardUnavailable={boardResult.status === "rejected"}
      query={{ q: query.q, country, curator: query.curator, countryParam: query.country, filterParams: boardFilterParams(query.filters) }}
      requestedStage={singleValue(params.stage) ?? null}
    />
  );
}

function boardHref(query: BoardQuery): string {
  const params = new URLSearchParams();
  if (query.q !== null) params.set("q", query.q);
  if (query.country !== null) params.set("country", query.country);
  if (query.curator !== null) params.set("curator", query.curator);
  for (const [name, value] of boardFilterParams(query.filters)) params.append(name, value);
  const search = params.toString();
  return search ? `/admissions-pipeline?${search}` : "/admissions-pipeline";
}

function parseBoardQuery(params: SearchParams): Readonly<{ query: Omit<BoardQuery, "country">; countryParam: AdmissionsPipelineCountryParam }> {
  return Object.freeze({
    query: Object.freeze({
      q: parseSearchText(params.q),
      curator: parseCurator(params.curator),
      filters: parseAdmissionsBoardFilterState(params) ?? notFound(),
    }),
    countryParam: parseCountry(params.country),
  });
}

/** Тот же адрес доски без прежнего `?tab=`: остальные параметры (и повторяемые теги) переносятся как есть, их проверит доска. */
function withoutTab(params: SearchParams): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (name === "tab" || value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) search.append(name, item);
  }
  const query = search.toString();
  return query ? `/admissions-pipeline?${query}` : "/admissions-pipeline";
}

function parseSearchText(raw: string | string[] | undefined): string | null {
  const value = singleValue(raw);
  if (value === undefined) return null;
  if (CONTROL_CHARACTER_PATTERN.test(value) || value.length > MAX_QUERY_LENGTH) notFound();
  const normalized = value.trim();
  return normalized === "" ? null : normalized;
}

function parseCountry(raw: string | string[] | undefined): AdmissionsPipelineCountryParam {
  return parseAdmissionsPipelineCountry(singleValue(raw)) ?? notFound();
}

function parseCurator(raw: string | string[] | undefined): string | null {
  const value = singleValue(raw);
  if (value === undefined || value === "") return null;
  if (!UUID_PATTERN.test(value)) notFound();
  return value;
}

function singleValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) notFound();
  return value;
}
