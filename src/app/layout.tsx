import type { Metadata } from "next";
import { headers } from "next/headers";
import "@fontsource-variable/golos-text/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "./globals.css";
import { getLocale } from "@/lib/i18n";
import { smartAppBannerForHost } from "@/lib/portal/app-store";
import { CONSENT_GATE_PATH_HEADER } from "@/lib/portal/consent-gate";
import { readRequestTheme } from "@/lib/theme-server";

// Баннер Safari «Открыть в приложении» (29.11.2026): метатег `apple-itunes-app` только на хосте кабинета студента
// (app.evoadmissions.com), то есть на входе, анкете по личной ссылке, страницах auth и в кабинете. На хосте сотрудников и
// на любом другом метатега нет и разметка прежняя; на `/apply` без `invite=` его тоже нет. Правило и причина, почему нет
// `app-argument`: lib/portal/app-store.ts. Путь запроса — заголовок, который ставит src/proxy.ts (имя из consent-gate.ts).
export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const itunes = smartAppBannerForHost(requestHeaders.get("host"), requestHeaders.get(CONSENT_GATE_PATH_HEADER));
  return {
    title: {
      default: "EVO Admissions CRM",
      template: "%s | EVO Admissions CRM",
    },
    description: "EVO Admissions CRM для студентов, заявок в вузы, документов, виз, задач и финансов",
    ...(itunes ? { itunes } : {}),
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Тема ставится на сервере в самой разметке, до первой отрисовки: без
  // вспышки и без скрипта. Без cookie — светлая, тема ОС не читается
  // (решение владельца 02.10); хост сотрудников всегда светлый.
  const [locale, theme] = await Promise.all([getLocale(), readRequestTheme()]);
  return (
    <html
      lang={locale}
      data-theme={theme}
      style={{ colorScheme: theme }}
      suppressHydrationWarning
      className="h-full antialiased"
    >
      <body className="min-h-full">
        {children}
      </body>
    </html>
  );
}
