// Строка «‹ Ещё» / «‹ Учёба» / «‹ Главная» над заголовком корня раздела, открытого из оглавления вкладки или с «Главной» (новый вид,
// 30.11.2026). Один вид и одно место назначения на все разделы: куда вести и как подписать решает `useSectionBack`
// (`shell/sections.ts` - то же место, что у «Назад» Android). Глубже в стеке раздела (карточка, урок) строки нет: там своя стрелка.
import { BackRow } from "@/features/hub/controls";
import { useSectionBack } from "@/shell/useSectionBack";

export function SectionBackRow({ section, testID }: { section: string; testID?: string }) {
  const back = useSectionBack(section);
  if (!back) return null;
  return <BackRow label={back.label} accessibilityLabel={back.accessibilityLabel} onPress={back.onPress} testID={testID ?? `${section}-back`} />;
}
