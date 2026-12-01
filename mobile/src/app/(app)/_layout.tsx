import { Tabs, usePathname } from "expo-router";
import { useContext, useEffect, useMemo } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { PortalPoll } from "@/api/PortalPoll";
import { PortalApiProvider, type PortalApi } from "@/api/PortalApi";
import { getConfig } from "@/config";
import { EviMemoryProvider } from "@/features/learning/evi/EviMemory";
import { UniversityIndexWarmup } from "@/features/universities/IndexWarmup";
import { getSupabase, platformTransport } from "@/lib/supabase";
import { setCurrentPath } from "@/shell/current-path";
import { PollFailureNotice } from "@/shell/PollFailureNotice";
import { SECTIONS, isAllowed } from "@/shell/sections";
import { TabBar } from "@/shell/TabBar";
import { useTopNoticeShown } from "@/shell/top-chrome";
import type { AccessTier } from "@/session/access";
import { useSession } from "@/session/SessionProvider";
import { useOptionalTheme } from "@/theme/ThemeProvider";
import { useReducedMotion } from "@/ui/motion";

/**
 * Оболочка кабинета (новый вид приложения, 30.11.2026): плавающая панель-капсула на пять вкладок («Главная», «Документы», «Чаты»,
 * «Учёба», «Ещё»; у approved три), без верхней полосы с ☰ и без кнопки «Написать EVO» - чат стал вкладкой, разделы меню открываются
 * из «Учёбы» и «Ещё». Сверху только безопасная зона у каждого экрана (кроме «Главной»: её фото уходит под строку состояния). Разделы вне уровня
 * закрыты Tabs.Protected, поэтому на них нельзя попасть по ссылке. Всё, что кабинет держит в памяти (кэш чтений, разговор с Эви),
 * живёт, пока открыта эта оболочка: выход размонтирует её (`session` пуст), и чужого не остаётся.
 */
export default function AppLayout() {
  const { state } = useSession();
  const session = state.kind === "active" ? state.session : null;
  // Транспорт и кэш чтений живут, пока открыт кабинет; после выхода пересоздаются.
  const api = useMemo<PortalApi | null>(
    () =>
      session
        ? {
            transport: platformTransport(getSupabase()),
            studentCaseId: session.portalCase.id,
            displayName: session.authority.displayName,
            tier: session.tier,
            canSelectPrograms: session.portalCase.caseState === "active" && session.portalCase.portalActivatedAt !== null,
            userKey: session.authority.authUserId,
            membershipId: session.authority.membershipId,
            organizationId: session.authority.organizationId,
            portalBaseUrl: getConfig().portalBaseUrl,
            getAccessToken: async () => (await getSupabase().auth.getSession()).data.session?.access_token ?? null,
            refreshAccessToken: async () => {
              const { data, error } = await getSupabase().auth.refreshSession();
              return error ? null : (data.session?.access_token ?? null);
            },
          }
        : null,
    [session],
  );
  if (!session || !api) return null;
  const tier = session.tier;

  return (
    <PortalApiProvider api={api}>
      {/* Разговор с Эви держится, пока открыт кабинет (веб #1530): память снаружи экранов, переход и «Назад» её не сбрасывают. */}
      <EviMemoryProvider>
      <PortalPoll>
      <UniversityIndexWarmup />
      <CabinetColumn tier={tier} />
      </PortalPoll>
      </EviMemoryProvider>
    </PortalApiProvider>
  );
}

/**
 * Колонка кабинета: «Не удалось обновить уведомления» (пока последний опрос не удался) и вкладки. Карточка стоит в потоке, а не поверх:
 * экраны ниже сдвигаются (QA#2, D4).
 * Безопасная зона сверху - у каждого экрана своя (`sceneStyle`), а не одна полоса над вкладками: у «Главной» её нет (фото под строкой
 * состояния), и общая полоса меняла высоту в начале смены вкладки - уходящий и приходящий экраны дёргались на высоту строки состояния.
 * Пока стоит карточка, отступ сверху даёт она, экраны начинаются сразу под ней.
 * У сцены свой фон - фон страницы (`tokens.bg`): отступ безопасной зоны над содержимым иначе красится серым цветом навигатора по
 * умолчанию, и в тёмной теме над страницей встаёт светлая полоса (QA 30.11.2026, D1). Тот же фон навигатору даёт его тема
 * (`theme/NavigationThemeProvider.tsx`): им закрыта и подложка между сценами при смене вкладки.
 */
function CabinetColumn({ tier }: { tier: AccessTier }) {
  const pathname = usePathname();
  const motionless = useReducedMotion();
  // Без SafeAreaProvider (тесты раскладки) отступа нет, а не ошибка; без провайдера темы - цвета навигатора по умолчанию.
  const safeTop = useContext(SafeAreaInsetsContext)?.top ?? 0;
  const theme = useOptionalTheme();
  const noticeShown = useTopNoticeShown();
  // Над белой шапкой беседы полоса строки состояния тоже белая, а не цвета страницы.
  const chat = pathname === "/messages/chat";
  // `go()` ставит переходу с «Главной» в раздел метку `from=home` (`shell/sections.ts`): для этого ему нужен путь открытого экрана.
  useEffect(() => {
    setCurrentPath(pathname);
    return () => setCurrentPath(null);
  }, [pathname]);
  return (
    <View style={{ flex: 1 }}>
      <PollFailureNotice topInset={safeTop} />
      <View style={{ flex: 1 }}>
        {/* Смена вкладки - мягкая смена кадров самим навигатором (а не вход страницы `pt-enter-page` веба: экраны на телефоне
            двигает навигатор, docs/mobile/PLAN.md). При «Уменьшить движение» вкладки меняются сразу.
            «Назад» Android по-прежнему ведёт на «Главную» (`firstRoute`, и после входа по ссылке тоже); из разделов «Учёбы» и «Ещё» -
            в их оглавление (`TabBar`, `hubBackTarget`). */}
        <Tabs
          tabBar={(props) => <TabBar {...props} />}
          screenOptions={({ route }) => ({
            headerShown: false,
            animation: motionless ? "none" : "fade",
            sceneStyle: {
              paddingTop: route.name === "home" || noticeShown ? 0 : safeTop,
              ...(theme ? { backgroundColor: route.name === "messages" && chat ? theme.tokens.surface : theme.tokens.bg } : null),
            },
          })}
        >
          {SECTIONS.map((section) => (
            <Tabs.Protected key={section.id} guard={isAllowed(section.id, tier)}>
              <Tabs.Screen name={section.id} options={{ title: section.id }} />
            </Tabs.Protected>
          ))}
          {/* Оглавления вкладок «Учёба» и «Ещё»: разделы, что раньше были в меню ☰. */}
          <Tabs.Screen name="study" options={{ title: "study" }} />
          <Tabs.Screen name="more" options={{ title: "more" }} />
          {/* Экраны кабинета вне панели: без объявления вкладка не показывается, а переход на неё уходит на «Главную». */}
          <Tabs.Screen name="application" options={{ title: "application" }} />
          <Tabs.Screen name="preparations" options={{ title: "preparations" }} />
        </Tabs>
      </View>
    </View>
  );
}
