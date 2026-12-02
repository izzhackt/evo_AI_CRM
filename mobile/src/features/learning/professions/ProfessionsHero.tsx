// Верх «Профессий» (веб: `ProfessionsEviHero.tsx` и `ProfessionsTestHero.tsx`, решение владельца 17.11.2026): вход в подбор с Эви
// вместо карточки теста интересов; Эви не отвечает (нет ключа на сервере) или студент отозвал согласие - прежняя карточка теста.
// Профориентация живёт только здесь (с 03.12.2026 её нет в «Тестах», `tests/catalog-visibility.ts`): у пройденного теста карточка
// сама открывает результат. Вкладки «Каталог | Подбор с Эви» из веба в приложении не нужны: Эви открывается отдельным экраном со стрелкой
// «назад» (нативная навигация), поэтому здесь только сам блок.
// Новый вид (01.12.2026): белая карточка без рамки, подпись над заголовком серым (не красным капителью), заголовок 19 жирным, одна
// красная кнопка; «Пройти заново» - вторая кнопка с линией. Строки «Несколько вопросов — и три профессии из каталога» у Эви нет
// (правило владельца 01.12.2026: на экране заголовки, данные и кнопки); ключ `evi.heroMeta` в словаре веба остаётся.
import { Compass, FileText, RotateCcw } from "lucide-react-native";
import { View } from "react-native";

import { formatPortalString } from "@web/lib/portal/i18n";

import { PrimaryButton, SecondaryButton } from "@/features/hub/controls";
import { HubCard, IconTile, ProgressLine, font } from "@/features/hub/parts";
import { EviRobot } from "@/features/learning/evi/EviRobot";
import { testHeroView, type InterestTestState } from "@/features/learning/professions/model";
import type { PortalStrings } from "@/i18n";
import { Text } from "@/ui/Text";

type Strings = PortalStrings<"professions">;

/** Подпись над заголовком («Подбор с Эви», «Тест интересов»): серым, 13 полужирным, как «План до экзамена» у CSCA. */
function Kicker({ children }: { children: string }) {
  return (
    <Text variant="caption" tone="text2" style={font.label}>
      {children}
    </Text>
  );
}

function HeroTitle({ children }: { children: string }) {
  return (
    <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
      {children}
    </Text>
  );
}

/** «Подбор с Эви», «Не знаешь, кем стать?», неподвижный робот и одна кнопка в Эви. */
export function EviHero({ strings, onOpen }: Readonly<{ strings: Strings; onOpen: () => void }>) {
  return (
    <HubCard testID="evi-hero" style={{ padding: 16, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <EviRobot face="happy" settled still size={56} testID="evi-hero-robot" />
        <View style={{ flex: 1, gap: 2 }}>
          <Kicker>{strings["tab.evi"]}</Kicker>
          <HeroTitle>{strings.testTitle}</HeroTitle>
        </View>
      </View>
      <PrimaryButton label={strings["evi.heroAction"]} onPress={onOpen} testID="professions-evi-open" />
    </HubCard>
  );
}

/** Тот же вопрос, что у Эви, и тест интересов: сколько утверждений, прогресс начатого или «Тест пройден», одно действие по состоянию. */
export function TestHero({ strings, state, onOpen, result = null }: Readonly<{ strings: Strings; state: InterestTestState | null; onOpen: () => void; /** «Открыть результат» (подпись из словаря «Тестов»); есть, когда в каталоге есть пройденная попытка. */ result?: Readonly<{ label: string; onOpen: () => void }> | null }>) {
  const view = testHeroView(state);
  const label = view.action === "continue" ? strings.testContinue : view.action === "retake" ? strings.testRetake : strings.testStart;
  const count = view.answered === null ? null : formatPortalString(strings.testProgress, { answered: String(view.answered), total: String(view.total) });
  const word = view.draft ? strings.testDraft : strings.testDone;
  return (
    <HubCard testID="test-hero" style={{ padding: 16, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <IconTile icon={Compass} />
        <View style={{ flex: 1, gap: 2 }}>
          <Kicker>{strings.testKicker}</Kicker>
          <HeroTitle>{strings.testTitle}</HeroTitle>
          <Text variant="secondary" tone="text2" style={font.sub}>
            {formatPortalString(strings.testMeta, { count: String(view.total) })}
          </Text>
        </View>
      </View>
      {view.answered !== null && count !== null ? (
        <View style={{ gap: 8 }} testID="test-hero-progress">
          {/* Состояние словом (пройденный - зелёным, как строки тестов на «Учёбе») и «12 из 92»; при узком экране число уходит строкой ниже. */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 12 }}>
            <Text variant="secondary" tone={view.draft ? "text2" : "ok"} style={font.sub}>
              {word}
            </Text>
            <Text variant="secondary" style={[font.label, { fontVariant: ["tabular-nums"] }]} testID="test-hero-count">
              {count}
            </Text>
          </View>
          <ProgressLine done={view.answered} total={view.total} label={`${word}: ${count}`} testID="test-hero-bar" />
        </View>
      ) : null}
      {/* Как карточка теста в «Тестах»: у пройденного главная «Открыть результат», «Пройти заново» второй кнопкой; у начатого после пройденного
          главная «Продолжить», результат вторым. */}
      {view.action === "retake" ? (
        <>
          {result ? <PrimaryButton label={result.label} onPress={result.onOpen} testID="professions-test-result" /> : null}
          <SecondaryButton label={label} icon={RotateCcw} onPress={onOpen} testID="professions-test-open" />
        </>
      ) : (
        <>
          <PrimaryButton label={label} onPress={onOpen} testID="professions-test-open" />
          {result ? <SecondaryButton label={result.label} icon={FileText} onPress={result.onOpen} testID="professions-test-result" /> : null}
        </>
      )}
    </HubCard>
  );
}
