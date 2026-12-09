import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { chineseLessonAvailableFor, type ChineseLessonCard } from "@web/lib/portal/chinese-lesson";

import { usePortalApi } from "@/api/PortalApi";
import { useCountryChoice } from "@/api/queries";
import { readChineseLesson, writeChineseLesson, type ChineseLessonWriteKind } from "@/features/chinese/chinese-api";

const cardKey = (userKey: string) => ["portal", userKey, "chinese-lesson"] as const;

/**
 * Раздел «Китайский» виден не клиенту всегда, клиенту только с выбором «Китай» (веб: `chineseLessonAvailableFor`, одно правило на
 * два клиента). Выбор страны читается только у клиента; `pending` — он ещё не прочитан, сбой чтения считается «не Китай».
 */
export function useChineseAccess(): { pending: boolean; available: boolean } {
  const { tier } = usePortalApi();
  const choice = useCountryChoice();
  if (tier === "approved") return { pending: false, available: true };
  return { pending: choice.isPending, available: chineseLessonAvailableFor(tier, choice.data ?? null) };
}

export function useChineseLesson(enabled = true) {
  const { transport, userKey } = usePortalApi();
  return useQuery({ queryKey: cardKey(userKey), queryFn: () => readChineseLesson(transport), enabled });
}

/** Запись и отмена: ответ базы (свежая карточка) сразу кладётся в кэш; при конфликте карточку перечитывает экран. */
export function useChineseLessonWrite() {
  const { transport, userKey } = usePortalApi();
  const client = useQueryClient();
  return useMutation<ChineseLessonCard, Error, { kind: ChineseLessonWriteKind; lessonId: string }>({
    mutationFn: ({ kind, lessonId }) => writeChineseLesson(transport, kind, lessonId),
    onSuccess: (card) => client.setQueryData(cardKey(userKey), card),
    onError: () => void client.invalidateQueries({ queryKey: cardKey(userKey) }),
  });
}
