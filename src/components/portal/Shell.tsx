"use client";

import { useLinkStatus } from "next/link";
import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { usePathname } from "next/navigation";
import {
  BriefcaseBusiness,
  CaseSensitive,
  CircleUserRound,
  FileText,
  House,
  Landmark,
  LogOut,
  ListChecks,
  Menu,
  MessageCircle,
  MessagesSquare,
  NotebookPen,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { ChineseIcon } from "@/components/portal/language-icons";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type RefObject,
} from "react";

import { PortalNotificationUpdates } from "./PortalNotificationUpdates";
import { PortalStaleDeploymentNotice } from "./PortalStaleDeploymentNotice";
import { RailFooter } from "./RailFooter";

import { EvoLogo } from "@/components/platform/brand/EvoLogo";
import { EvoMark } from "@/components/platform/brand/EvoMark";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { Locale } from "@/lib/i18n-data";
import {
  formatPortalString,
  getPortalStrings,
  type PortalStrings,
} from "@/lib/portal/i18n";
import { writePortalRailChoice } from "@/lib/portal/rail-choice";
import { WRITE_EVO_HREF } from "@/lib/portal/write-evo";
import { logoutStudentPortalAction } from "@/lib/student-portal-auth-actions";
import { EviMemoryProvider } from "@/components/portal/evi/EviMemory";
import type { Theme } from "@/lib/theme";

/**
 * Портальный shell (PORT-2, дизайн-контракт
 * docs/design/portal/design-contract.md): слева рейл на всю высоту —
 * логотип и тема, разделы, язык и карточка студента («Выйти» — в «Профиле» и внизу меню телефона);
 * на узком экране — полоса сверху (логотип, колокольчик, тема) и нижняя
 * панель вкладок. Стили — только pt-классы из src/app/(portal)/portal.css.
 *
 * Телефон (08.11.2026, по образцу кабинета Акылмана): парящая панель из
 * четырёх вкладок (PHONE_TABS) и тёмное меню слева со всеми разделами по
 * кнопке в шапке. Первым в DOM идёт полный список разделов — на широком
 * экране это рейл, на телефоне меню; за ним список вкладок, который виден
 * только на телефоне. Поэтому первая ссылка на раздел в nav — всегда ссылка
 * рейла.
 *
 * Движение (анимации кабинета студента, PLAN_CHANGES 02.10): страница в
 * `#portal-content` оборачивается в `display: contents`-обёртку с key=pathname —
 * узлы страницы создаются заново на каждой смене маршрута и проигрывают вход
 * (portal.css, раздел «Движение»); один индикатор активной вкладки переезжает
 * между пунктами по CSS-переменным, которые считает `useActiveTabIndicator`.
 *
 * Смоук-якоря production-прогона (scripts/release/evo-production-browser-smoke.mjs +
 * tests/production-browser-smoke.test.mjs): data-testid="student-portal-shell"
 * на корне и ровно один <nav aria-label="Разделы кабинета"> с видимой ссылкой
 * href="/portal" (с #1412 вторая такая же — в скрытой на широком экране нижней
 * панели). Байт-в-байт; менять — только вместе со смоук-скриптом и его
 * контракт-тестом в одном PR (правило изоляции дизайн-контракта).
 */

/**
 * Уровень доступа из серверного actor.accessTier: единый authority для
 * главной, навигации и уведомлений.
 */
export type PortalAccessTier = "approved" | "assisted";

/**
 * Честная навигация: только реально существующие сегодня разделы
 * (Избранное — PORT-3b, Профиль — PORT-5a, Профессии/Английский — PORT-4c,
 * оба tier'а по дизайн-контракту).
 */
const SECTIONS = [
  // #1355 (09.11.2026): одна «Главная» на /portal — вход после логина, «Что сделать сейчас» первым блоком и «Мой
  // список» (вузы и программы) ниже. Прежний /portal/home перенаправляется сюда, пункта «Поступление» нет. Смоук-якорь
  // a[href="/portal"] в этом nav остаётся единственным (с #1412 вторая такая же — в нижней панели телефона).
  { href: "/portal", key: "nav.home", tiers: ["approved", "assisted"] },
  { href: "/portal/documents", key: "nav.documents", tiers: ["assisted"] },
  // 03.11.2026: «Оплата» снова пункт меню (слово пользователя): ссылки на
  // начисления на «Поступлении» больше нет.
  { href: "/portal/payments", key: "nav.payments", tiers: ["assisted"] },
  { href: "/portal/messages", key: "nav.messages", tiers: ["assisted"] },
  // 03.11.2026: рейл по группам, как в кабинете-образце пользователя: «Выбор»
  // (вузы, профессии) и «Учёба» (английский, CSCA, тесты). «Избранное» —
  // вкладка «Вузы» на «Моём поступлении», своего пункта нет.
  { href: "/portal/universities", key: "nav.universities", tiers: ["approved", "assisted"], group: "nav.groupChoice" },
  { href: "/portal/professions", key: "nav.professions", tiers: ["approved", "assisted"] },
  { href: "/portal/english", key: "nav.english", tiers: ["approved", "assisted"], group: "nav.groupPrep" },
  // S5.1: CSCA рядом с «Английским». С 21.11.2026 пункт только у студента с выбором «Китай» (`cscaOnly`).
  { href: "/portal/csca", key: "nav.csca", tiers: ["approved", "assisted"], cscaOnly: true },
  // 09.12.2026: «Китайский» — бесплатные онлайн-уроки; не клиенту всегда, клиенту только с выбором «Китай» (`chineseOnly`).
  { href: "/portal/chinese", key: "nav.chinese", tiers: ["approved", "assisted"], chineseOnly: true },
  { href: "/portal/tests", key: "nav.tests", tiers: ["approved", "assisted"] },
  { href: "/portal/profile", key: "nav.profile", tiers: ["approved", "assisted"] },
] as const satisfies readonly {
  href: string;
  key: keyof PortalStrings<"shell">;
  tiers: readonly PortalAccessTier[];
  /** Подпись группы над пунктом — только в рейле широкого экрана. */
  group?: keyof PortalStrings<"shell">;
  /** Пункт только для студента, чей выбор страны — Китай. */
  cscaOnly?: true;
  /** Пункт «Китайский»: виден, когда раздел доступен студенту (`chineseLessonAvailableFor`). */
  chineseOnly?: true;
}[];

/**
 * Вкладки парящей нижней панели телефона (08.11.2026, по образцу кабинета Акылмана; #1355 — без «Поступления»): три
 * главных раздела — «Главная», «Документы», «Входящие»; все разделы (в том числе «Оплата») — в тёмном меню, которое
 * выезжает слева по кнопке в шапке и работает как «Ещё». У студента без сопровождения вкладка одна — панель не рисуется.
 */
const PHONE_TABS: readonly string[] = ["/portal", "/portal/documents", "/portal/messages"];

/** Раздел, который на широком экране ведёт карточка студента внизу рейла. */
const RAIL_ACCOUNT_HREF = "/portal/profile";

/**
 * Индикатор активной вкладки. Один элемент `.pt-nav-indicator` переезжает между
 * пунктами нижней панели телефона (по горизонтали) и рейла (по вертикали)
 * transform-переходом из portal.css; Shell только считает положение активного
 * пункта (offset-значения, на них не влияют transform нажатия) и кладёт его в
 * --pt-ind-x/-y/-w/-h на <nav>. data-indicator на <nav> включает индикатор и
 * прячет прежние статические планки ::before: до гидрации и без скрипта вкладка
 * отмечена ими, так что смена не мигает. Первая постановка, смена размера окна
 * и возврат с неотмеченного маршрута ставят индикатор мгновенно (snap), едет он
 * только при смене активного пункта.
 */
function useActiveTabIndicator(navRef: RefObject<HTMLElement | null>, pathname: string, sectionCount: number) {
  const placeRef = useRef<(snap: boolean) => void>(() => {});

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const place = (snap: boolean) => {
      const wide = window.matchMedia("(min-width: 768px)").matches;
      // Телефон: вкладки панели; ссылки меню индикатору не принадлежат.
      // Широкий экран: рейл — полный список разделов.
      const target = nav.querySelector<HTMLElement>(
        wide
          ? '.pt-nav-full li:not([data-rail-hidden]) > .pt-nav-link[aria-current="page"]'
          : '.pt-nav-bar .pt-nav-link[aria-current="page"]',
      );
      const instant = snap || nav.getAttribute("data-indicator") !== "ready";
      if (instant) nav.setAttribute("data-indicator-snap", "");
      if (target) {
        nav.style.setProperty("--pt-ind-x", String(target.offsetLeft));
        nav.style.setProperty("--pt-ind-y", String(target.offsetTop));
        nav.style.setProperty("--pt-ind-w", String(target.offsetWidth));
        nav.style.setProperty("--pt-ind-h", String(target.offsetHeight));
      }
      nav.setAttribute("data-indicator", target ? "ready" : "none");
      if (instant) {
        // Принудительный пересчёт стиля с transition: none, затем снимаем snap.
        void nav.offsetWidth;
        nav.removeAttribute("data-indicator-snap");
      }
    };
    placeRef.current = place;
    place(false);
  }, [navRef, pathname, sectionCount]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === "undefined") return;
    // Первое уведомление ResizeObserver приходит сразу после observe() и
    // отменило бы переход, начатый сменой маршрута: пропускаем его.
    let initial = true;
    const observer = new ResizeObserver(() => {
      if (initial) {
        initial = false;
        return;
      }
      placeRef.current(true);
    });
    observer.observe(nav);
    return () => observer.disconnect();
  }, [navRef]);
}

function NavigationLabel({ label, opening }: { label: string; opening: string }) {
  const { pending } = useLinkStatus();
  return (
    <>
      <span className="pt-nav-label">{label}</span>
      <span aria-hidden="true" className="pt-nav-pending">{pending ? "…" : ""}</span>
      <span className="pt-sr-only" role="status">{pending ? opening : ""}</span>
    </>
  );
}

/*
 * Значки разделов — готовый набор Lucide (lucide-react, уже в проекте у shadcn/ui), по смыслу названий (08.11.2026,
 * пользователь: «мне не нравятся иконки, можешь лучше нарисовать и в тему названиям»). Один штрих 1.75 на 20 px.
 */
const SECTION_ICONS: Record<(typeof SECTIONS)[number]["key"], LucideIcon> = {
  "nav.home": House,
  "nav.documents": FileText,
  "nav.payments": Wallet,
  "nav.messages": MessagesSquare,
  // Университеты: здание с колоннами.
  "nav.universities": Landmark,
  // Профессии: портфель.
  "nav.professions": BriefcaseBusiness,
  // Английский: латинские буквы «Aa» (09.12.2026: без китайского знака).
  "nav.english": CaseSensitive,
  // CSCA: тетрадь с ручкой — подготовка к экзамену.
  "nav.csca": NotebookPen,
  // Китайский: иероглиф «中».
  "nav.chinese": ChineseIcon,
  // Тесты: список с отметками.
  "nav.tests": ListChecks,
  "nav.profile": CircleUserRound,
};

function SectionIcon({ section }: { section: (typeof SECTIONS)[number]["key"] }) {
  const Icon = SECTION_ICONS[section];
  return <Icon className="pt-nav-icon" size={20} strokeWidth={1.75} aria-hidden="true" />;
}

export function Shell({
  children,
  displayName,
  accessTier,
  locale,
  theme,
  release = null,
  studyCountry = null,
  cscaAvailable = false,
  chineseAvailable = false,
  railCollapsed = false,
}: {
  children: React.ReactNode;
  displayName: string;
  accessTier: PortalAccessTier;
  locale: Locale;
  theme: Theme;
  /** Ревизия сервера при отрисовке: по ней опрос узнаёт устаревшую сборку. */
  release?: string | null;
  /** Страна поступления для подписи в карточке внизу рейла; `null` — без неё. */
  studyCountry?: string | null;
  /** Раздел CSCA доступен: выбор страны студента — Китай (`cscaAvailableFor`). */
  cscaAvailable?: boolean;
  /** Раздел «Китайский» доступен (`chineseLessonAvailableFor`). */
  chineseAvailable?: boolean;
  /** Рейл свёрнут до значков (cookie `portal_rail`, читает layout). */
  railCollapsed?: boolean;
}) {
  const pathname = usePathname();
  const strings = getPortalStrings("shell", locale);
  const sections = SECTIONS.filter((section) =>
    (section.tiers as readonly PortalAccessTier[]).includes(accessTier) && (cscaAvailable || !("cscaOnly" in section))
    && (chineseAvailable || !("chineseOnly" in section)));
  // Плавающая кнопка «Написать EVO» (10.11.2026): чат есть только у клиента с сопровождением; на самих «Входящих»
  // она лишняя. Экраны согласий, входа и анкеты живут вне оболочки, поэтому кнопки там нет по построению.
  const chatFab = accessTier === "assisted" && pathname !== "/portal/messages" && !pathname.startsWith("/portal/messages/");
  const chatLabel = getPortalStrings("home", locale).writeAction;
  const tabSections = sections.filter((section) => PHONE_TABS.includes(section.href));

  const isActive = (section: (typeof SECTIONS)[number]) =>
    pathname === section.href
    || (section.href !== "/portal" && pathname.startsWith(`${section.href}/`));

  // Меню телефона принадлежит одному адресу: любая смена адреса — тап по разделу,
  // «Назад», «Вперёд» — закрывает его, и возврат на тот же адрес его не
  // открывает (Shell живёт в общем layout, состояние переживает навигацию).
  // Сброс при смене адреса делается прямо в рендере, без эффекта: меню не
  // успевает мигнуть открытым.
  const menuId = useId();
  const [openAt, setOpenAt] = useState<string | null>(null);
  if (openAt !== null && openAt !== pathname) setOpenAt(null);
  const menuOpen = openAt === pathname;
  const navRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [unread, setUnread] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState(railCollapsed);
  const toggleRail = () => {
    writePortalRailChoice(!collapsed);
    setCollapsed(!collapsed);
  };
  useActiveTabIndicator(navRef, pathname, sections.length);

  // Меню не диалог: страница под ним доступна. Закрывают его Escape (фокус
  // возвращается на кнопку меню), касание вне меню и уход фокуса с него.
  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpenAt(null);
      toggleRef.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && navRef.current?.contains(event.target)) return;
      // Кнопка меню переключает его сама: касание по ней не считается «вне».
      if (event.target instanceof Node && toggleRef.current?.contains(event.target)) return;
      setOpenAt(null);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menuOpen]);

  const closeWhenFocusLeaves = (event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (menuOpen && next instanceof Node && !event.currentTarget.contains(next)) setOpenAt(null);
  };

  const renderSection = (section: (typeof SECTIONS)[number]) => {
    const label = strings[section.key];
    const active = isActive(section);
    // Непрочитанное — числом у «Входящих» в рейле (колокольчик остался на телефоне).
    const count = section.href === "/portal/messages" && unread !== null && unread > 0 ? unread : null;
    const item = (
      // «Профиль» на широком экране открывает карточка студента внизу рейла
      // (RailFooter), поэтому пункт виден только в меню телефона.
      <li key={section.href} data-rail-hidden={section.href === RAIL_ACCOUNT_HREF ? "" : undefined}>
        <IntentPrefetchLink
          href={section.href}
          aria-current={active ? "page" : undefined}
          className="pt-nav-link"
          // Свёрнутый рейл: подпись скрыта визуально, подсказка — по наведению.
          title={collapsed ? label : undefined}
          onClick={() => setOpenAt(null)}
        >
          <SectionIcon section={section.key} />
          <NavigationLabel
            label={label}
            opening={formatPortalString(strings.openingSection, { label })}
          />
          {count === null ? null : (
            <>
              <span className="pt-nav-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span>
              <span className="pt-sr-only">{formatPortalString(strings.notificationsUnread, { count: String(count) })}</span>
            </>
          )}
        </IntentPrefetchLink>
      </li>
    );
    if (!("group" in section)) return item;
    // Подпись группы — визуальная: смысл пунктов ясен из их имён.
    return [
      <li key={`${section.href}-group`} className="pt-nav-group" aria-hidden="true">{strings[section.group]}</li>,
      item,
    ];
  };

  return (
    <div className="pt-shell" data-testid="student-portal-shell" data-rail={collapsed ? "collapsed" : undefined} data-chat-fab={chatFab ? "" : undefined}>
      <a href="#portal-content" className="pt-skip-link">
        {strings.skipToContent}
      </a>

      <div className="pt-body">
        {/* Рейл (03.11.2026, по образцу кабинета пользователя): колонка на всю
            высоту — логотип и кнопка «Свернуть меню» сверху, разделы по
            группам, внизу язык, тема и карточка студента; свёрнутый — только
            значки. На телефоне обёртки нет (display: contents): шапка
            становится полосой сверху (логотип, колокольчик, тема), разделы —
            нижней панелью. */}
        <div className="pt-rail">
          <header className="pt-topbar">
            {/* Кнопка меню телефона: открывает тёмное меню со всеми разделами (на широком экране скрыта). */}
            <button
              ref={toggleRef}
              type="button"
              className="pt-menu-toggle"
              aria-expanded={menuOpen}
              aria-controls={menuId}
              aria-label={strings["nav.menu"]}
              onClick={() => setOpenAt(menuOpen ? null : pathname)}
            >
              <Menu size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <IntentPrefetchLink href="/portal" aria-label={strings.home} className="pt-topbar-logo">
              <EvoLogo width={88} className="pt-logo-full pt-logo-original" />
              {/* Тёмный рейл широкого экрана: тот же lockup с белыми буквами, без подложки (08.11.2026). */}
              <EvoLogo width={112} onDark className="pt-logo-full pt-logo-on-dark" />
              {/* Полоса телефона в тёмной теме: белые буквы без плашки, размер как у оригинала. */}
              <EvoLogo width={88} onDark className="pt-logo-full pt-logo-phone-dark" />
              <EvoMark size={32} tone="mono" className="pt-logo-mark" />
            </IntentPrefetchLink>
            <div className="pt-topbar-actions">
              {/* Опрос живёт всегда; колокольчик виден только на телефоне, в рейле — число у «Входящих». */}
              {accessTier === "assisted" ? (
                <PortalNotificationUpdates locale={locale} release={release} onUnreadChange={setUnread} />
              ) : null}
              {/* Тема — на виду (решение владельца 02.10): здесь на телефоне, внизу рейла на широком экране. */}
              <span className="pt-topbar-theme"><ThemeToggle locale={locale} initialTheme={theme} /></span>
              <button
                type="button"
                className="pt-rail-toggle"
                aria-expanded={!collapsed}
                aria-label={collapsed ? strings["rail.expand"] : strings["rail.collapse"]}
                title={collapsed ? strings["rail.expand"] : strings["rail.collapse"]}
                onClick={toggleRail}
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <rect x="3" y="3.5" width="14" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
                  <path d="M7.5 3.5v13" stroke="currentColor" strokeWidth="1.5" />
                </svg>
              </button>
            </div>
          </header>
          {/* Смоук-якорь: aria-label не локализуется до совместного PR со смоук-скриптом. */}
          <nav
            ref={navRef}
            aria-label="Разделы портала"
            className="pt-nav"
            onBlur={closeWhenFocusLeaves}
          >
            {/*
              Все разделы по группам: на широком экране это сам рейл, на телефоне — тёмное меню слева
              по кнопке в шапке (08.11.2026, по образцу кабинета Акылмана).
            */}
            <div id={menuId} className="pt-nav-menu" data-open={menuOpen ? "" : undefined}>
              <div className="pt-nav-menu-head" aria-hidden="true">
                <EvoLogo width={112} onDark />
              </div>
              <ul className="pt-nav-list pt-nav-full">
                {sections.map(renderSection)}
              </ul>
              {/* #1360: «Выйти» доступен из меню телефона, а не только из «Профиля» (на широком экране форма скрыта). */}
              <form action={logoutStudentPortalAction} className="pt-nav-logout">
                <button type="submit" className="pt-nav-link pt-nav-logout-button">
                  <LogOut className="pt-nav-icon" size={20} strokeWidth={1.75} aria-hidden="true" />
                  <span className="pt-nav-label">{strings.logout}</span>
                </button>
              </form>
            </div>
            {/* Телефон: парящая панель из четырёх вкладок; на широком экране скрыта. */}
            {tabSections.length > 1 ? (
              <ul
                className="pt-nav-list pt-nav-bar"
                style={{ "--pt-tab-count": tabSections.length } as CSSProperties}
              >
                {tabSections.map(renderSection)}
              </ul>
            ) : null}
            <span aria-hidden="true" className="pt-nav-indicator" />
          </nav>
          {/* Широкий экран: язык и карточка студента внизу рейла; на телефоне их нет. */}
          <RailFooter
            displayName={displayName}
            studyCountry={studyCountry}
            locale={locale}
            theme={theme}
            current={pathname === RAIL_ACCOUNT_HREF}
          />
        </div>

        {/*
          Существующие экраны продолжают жить в v3-мире без изменений до своих
          slice'ов — v3-world здесь сознательно, это не staff-shell.
        */}
        <div id="portal-content" tabIndex={-1} className="pt-content v3-world">
          {/*
            Разговор с Эви живёт, пока открыт кабинет: память — снаружи страниц и снаружи обёртки с key=pathname, которая
            пересоздаётся на каждом переходе.
          */}
          <EviMemoryProvider>
            {/* key=pathname: вход содержимого на каждой смене маршрута (portal.css, «Движение»). */}
            <div key={pathname} className="pt-route">
              {children}
            </div>
          </EviMemoryProvider>
        </div>
      </div>
      {chatFab ? (
        // Одна кнопка к команде EVO с любого экрана кабинета: тот же чат «Входящих», что раньше открывала карточка «Главной».
        <IntentPrefetchLink href={WRITE_EVO_HREF} className="pt-chat-fab" aria-label={chatLabel} title={chatLabel} data-testid="chat-fab">
          <MessageCircle size={24} strokeWidth={1.75} aria-hidden="true" />
        </IntentPrefetchLink>
      ) : null}
      <PortalStaleDeploymentNotice strings={strings} />
    </div>
  );
}
