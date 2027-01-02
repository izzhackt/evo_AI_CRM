import { execFileSync } from "node:child_process";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * Портальный a11y-гейт (PORT-6a): axe-core по СТАТИЧЕСКОМУ рендеру реальных
 * компонентов новых портальных экранов с настоящим portal.css — та же связка
 * AxeBuilder + WCAG-теги, что в staff-гейте
 * tests/e2e/platform-accessibility.spec.ts, но без живого Supabase-runtime
 * (данные — репрезентативные фикстуры E2-типов). Живой рендер остаётся за
 * E5-гейтом; поведение фокуса/live-областей после асинхронных действий
 * статический рендер не проверяет.
 *
 * Рендер выполняет tests/e2e/portal-static-render.cjs в ОТДЕЛЬНОМ
 * node-процессе: транспилер Playwright компилирует JSX компонентов в
 * CT-дескрипторы ({__pw_type}), а не в React-элементы, поэтому рендерить
 * настоящие компоненты внутри спеки нельзя.
 */

const WCAG_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
] as const;

type Surface = Readonly<{ name: string; html: string }>;

// Playwright компилирует спеки в CJS — __dirname доступен.
const surfaces: readonly Surface[] = JSON.parse(
  execFileSync(process.execPath, [join(__dirname, "portal-static-render.cjs")], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }),
);

const EXPECTED_SURFACES = [
  "admission-overview",
  // 08.11.2026: «Путь поступления» на «Поступлении»; выбор страны пути — отдельно (якорь #path один).
  "admission-path-choose",
  "admission-documents",
  "admission-notifications",
  // PORT-8c: экраны тестов в «Атласе» — каталог, раннер и результаты.
  "tests-catalog",
  "tests-runner",
  "tests-results",
  "professions-and-profile-forms",
  // PORT-9c: «Главная» кабинета — оба tier'а.
  "home-approved",
  "home-assisted",
  // 19.11.2026: дело завершено — «Поступление завершено» под шапкой пути.
  "home-path-finished",
  // 07.12.2026: страна выбрана, дела нет — в шапке «Главной» только «Все шаги», кнопки «Сменить страну» нет.
  "home-approved-path",
  // 09.11.2026: экран «Конфиденциальность» при первом входе (две обязательные галочки); карточки согласия на
  // «Главной» больше нет.
  "consent-gate",
  // 07.12.2026: «Страна поступления» в «Профиле» — единственное место смены страны (выбрана, не выбрана, не прочиталась).
  "profile-country",
  // Согласие на ИИ-помощников (25.10.2026): строка «Профиля» во всех состояниях.
  "profile-ai-consent",
  // 29.11.2026: карточка «Приложение EVO для iPhone» в «Профиле» (значок App Store, русский и кыргызский текст).
  "profile-app-store",
  // «Подбор с Эви» (16.11.2026, сцена и живой робот — 17.11): начало, разговор, итог, сбой, Эви без модели («Открыть
  // каталог») и лист выражений робота.
  "professions-evi-intro",
  "professions-evi-chat",
  "professions-evi-results",
  "professions-evi-failure",
  "professions-evi-offline",
  "professions-evi-moods",
  // 31.12.2026: «Занятия» CSCA главным экраном раздела (кнопка «Продолжить» и путь), в середине пути и у нового ученика.
  "csca-lessons",
  "csca-lessons-new",
] as const;

test("static render produces every expected portal surface", () => {
  expect(surfaces.map((surface) => surface.name)).toEqual([...EXPECTED_SURFACES]);
  for (const surface of surfaces) {
    expect(surface.html).toContain("<main");
    expect(surface.html).toContain("<h1");
  }
});

for (const name of EXPECTED_SURFACES) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`portal surface ${name} has no WCAG violations (${colorScheme})`, async ({ page }) => {
      const surface = surfaces.find((candidate) => candidate.name === name);
      if (!surface) throw new Error(`missing surface ${name}`);
      // Тема — выбор студента (<html data-theme>, решение владельца 02.10),
      // не тема ОС: ОС нарочно ставится противоположной, чтобы рендер её
      // не читал.
      await page.emulateMedia({ colorScheme: colorScheme === "dark" ? "light" : "dark" });
      await page.setContent(
        surface.html.replace('<html lang="ru">', `<html lang="ru" data-theme="${colorScheme}">`),
        { waitUntil: "domcontentloaded" },
      );
      // Анимации кабинета (вход, стаггер) — не нарушение: axe оценивает контраст
      // уже установившегося состояния, а не кадр с полупрозрачным текстом.
      await page.waitForFunction(() =>
        document.getAnimations().every((animation) =>
          animation.playState !== "running" || animation.effect?.getComputedTiming().iterations === Infinity));
      // Окно Эви с водяными знаками (17.11.2026): axe не видит фон под псевдоэлементом и пропускает контраст, поэтому
      // текст окна проверяется на сплошном цвете знака — худшем случае.
      if (name.startsWith("professions-evi")) {
        await page.addStyleTag({ content: ".pt-evi::before{display:none}.pt-evi{background:var(--pt-evi-mark)}" });
      }
      const results = await new AxeBuilder({ page })
        .withTags([...WCAG_TAGS])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}
