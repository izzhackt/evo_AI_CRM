// Значок в кнопке (`icon`): lucide перед подписью, 16 pt, линия 1.6, цветом подписи и через 6 pt от неё, как svg в `.pt-doc-pick`
// веба (`currentColor`, `gap: 6px`). Без значка кнопка прежняя; пока `busy`, вместо значка и подписи индикатор.
import { render, screen } from "@testing-library/react-native";
import { Upload } from "lucide-react-native";
import type { ComponentProps } from "react";
import { StyleSheet } from "react-native";

import { darkTokens, lightTokens } from "@/theme/tokens.generated";
import { ThemeProvider, type ThemeChoice } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";

type Node = ReturnType<typeof screen.getByTestId>;

async function show(props: Partial<ComponentProps<typeof Button>> = {}, theme: ThemeChoice = "light") {
  await render(
    <ThemeProvider initial={theme}>
      <Button label="Загрузить" onPress={() => undefined} testID="button" {...props} />
    </ThemeProvider>,
  );
  return screen.getByTestId("button");
}

const flat = (node: Node) => StyleSheet.flatten(node.props.style) as Record<string, unknown>;
/** Значок lucide рисуется хостом `RNSVGSvgView`; своего testID у него нет. */
const icons = (button: Node) => button.queryAll((node) => node.type === "RNSVGSvgView");
const childTypes = (button: Node) => button.children.map((child) => (typeof child === "string" ? child : child.type));

describe("Button без значка", () => {
  it.each(["primary", "ghost", "danger", "dangerSolid"] as const)("%s: прежняя кнопка, одна подпись, без svg и без ряда", async (variant) => {
    const button = await show({ variant });
    expect(icons(button)).toHaveLength(0);
    expect(childTypes(button)).toEqual(["Text"]);
    expect(flat(button).flexDirection).toBeUndefined();
    expect(flat(button).gap).toBeUndefined();
    expect(flat(screen.getByText("Загрузить")).flexShrink).toBeUndefined();
  });
});

describe("Button со значком", () => {
  it.each([
    ["ghost", "light", lightTokens.text],
    ["primary", "light", lightTokens.onAccent],
    ["danger", "light", lightTokens.error],
    ["dangerSolid", "light", lightTokens.onAccent],
    ["ghost", "dark", darkTokens.text],
    ["primary", "dark", darkTokens.onAccent],
  ] as const)("%s, тема %s: значок перед подписью, 16 pt, линия 1.6, цвет подписи, через 6 pt", async (variant, theme, ink) => {
    const button = await show({ variant, icon: Upload }, theme);
    expect(childTypes(button)).toEqual(["RNSVGSvgView", "Text"]);
    expect(icons(button)).toHaveLength(1);
    expect(icons(button)[0]?.props).toMatchObject({ className: "lucide lucide-upload", width: 16, height: 16, strokeWidth: 1.6, stroke: ink });
    const label = flat(screen.getByText("Загрузить"));
    expect(label.color).toBe(ink);
    // в ряду подпись сжимается и переносится при крупном шрифте, а не вылезает из кнопки
    expect(label.flexShrink).toBe(1);
    expect(flat(button)).toMatchObject({ flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", minHeight: 44 });
  });

  it("читалка слышит подпись: имя кнопки не меняется от значка", async () => {
    await show({ variant: "ghost", icon: Upload });
    expect(screen.getByRole("button", { name: "Загрузить" })).toBeTruthy();
  });

  it("пока busy: индикатор вместо значка и подписи, как и без значка", async () => {
    const button = await show({ variant: "ghost", icon: Upload, busy: true });
    expect(icons(button)).toHaveLength(0);
    expect(screen.queryByText("Загрузить")).toBeNull();
    expect(childTypes(button)).toEqual(["ActivityIndicator"]);
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });
  });
});
