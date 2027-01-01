import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChineseCourseList } from "@web/lib/portal/chinese-course";

import { usePortalApi } from "@/api/PortalApi";
import { readChineseCourses, writeChineseCourse, type ChineseCourseWriteKind } from "@/features/chinese/course-api";

const listKey = (userKey: string) => ["portal", userKey, "chinese-courses"] as const;

export function useChineseCourses(enabled = true) {
  const { transport, userKey } = usePortalApi();
  return useQuery({ queryKey: listKey(userKey), queryFn: () => readChineseCourses(transport), enabled });
}

/** Запись и отмена: свежий список из ответа сразу в кэш; при конфликте список перечитывается. */
export function useChineseCourseWrite() {
  const { transport, userKey } = usePortalApi();
  const client = useQueryClient();
  return useMutation<ChineseCourseList, Error, { kind: ChineseCourseWriteKind; courseId: string }>({
    mutationFn: ({ kind, courseId }) => writeChineseCourse(transport, kind, courseId),
    onSuccess: (list) => client.setQueryData(listKey(userKey), list),
    onError: () => void client.invalidateQueries({ queryKey: listKey(userKey) }),
  });
}
