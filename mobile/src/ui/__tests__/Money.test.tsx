// Денежная сумма везде одним начертанием - моноширинным (JetBrains Mono), решение владельца (правка к новому виду 30.11.2026).
// Прежде `<Text variant="data" bold>` менял гарнитуру на Golos: `bold` в `Text` всегда ставит Golos SemiBold, и плитки «Оплаты» были не моно.
import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { Money } from "@/ui/Money";
import { Text } from "@/ui/Text";
import { ThemeProvider } from "@/theme/ThemeProvider";

const family = (testID: string) => (StyleSheet.flatten(screen.getByTestId(testID).props.style as never) as Record<string, unknown>).fontFamily;
const flat = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style as never) as Record<string, unknown>;

describe("Money", () => {
  it("обычная сумма - JetBrains Mono Regular, жирная - Bold, средняя - Medium; размер и цвет по желанию", async () => {
    await render(
      <ThemeProvider>
        <Money testID="plain">600 $</Money>
        <Money testID="bold" weight="bold">600 $</Money>
        <Money testID="medium" weight="semibold" size={16}>600 $</Money>
        <Money testID="big" weight="bold" size={26} tone="text2">600 $</Money>
      </ThemeProvider>,
    );
    expect(family("plain")).toBe("JetBrainsMono-Regular");
    expect(family("bold")).toBe("JetBrainsMono-Bold");
    expect(family("medium")).toBe("JetBrainsMono-Medium");
    expect(flat("medium")).toMatchObject({ fontSize: 16 });
    expect(flat("big")).toMatchObject({ fontFamily: "JetBrainsMono-Bold", fontSize: 26 });
  });

  it("контраст с `Text variant=\"data\" bold`: тот переключал гарнитуру на Golos (поэтому суммы нельзя писать так)", async () => {
    await render(
      <ThemeProvider>
        <Text testID="old" variant="data" bold>
          600 $
        </Text>
      </ThemeProvider>,
    );
    expect(family("old")).toBe("GolosText-SemiBold");
  });
});
