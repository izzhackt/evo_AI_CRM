// Части нового вида для «Учёбы», «Ещё» и «Английского»: счётчик у заголовка секции (QA 30.11.2026, nit код-ревью #1633).
import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { SectionHeading } from "@/features/hub/parts";
import { LangProvider } from "@/i18n/LangProvider";
import { ThemeProvider } from "@/theme/ThemeProvider";

describe("SectionHeading: счётчик секции", () => {
  it("минимум 24 pt по высоте и ширине, а не ровно 24: при крупном шрифте цифра растёт, и жёсткая высота обрезала бы её", async () => {
    await render(
      <ThemeProvider>
        <LangProvider initial="ru">
          <SectionHeading title="Тесты" count={2} />
        </LangProvider>
      </ThemeProvider>,
    );
    const counter = screen.getByText("2").parent!;
    const flat = StyleSheet.flatten(counter.props.style as never) as Record<string, unknown>;
    expect(flat).toMatchObject({ minWidth: 24, minHeight: 24 });
    expect(flat).not.toHaveProperty("height");
  });

  it("без числа счётчика нет", async () => {
    await render(
      <ThemeProvider>
        <LangProvider initial="ru">
          <SectionHeading title="Выбор" />
        </LangProvider>
      </ThemeProvider>,
    );
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.getByText("Выбор")).toBeTruthy();
  });
});
