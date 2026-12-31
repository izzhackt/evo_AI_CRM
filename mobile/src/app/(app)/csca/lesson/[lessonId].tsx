import { useLocalSearchParams } from "expo-router";

import { LessonScreen } from "@/features/learning/csca/LessonScreen";
import { subjectFromParam } from "@/features/learning/csca/routes";

export default function CscaLessonRoute() {
  const { lessonId, subject } = useLocalSearchParams<{ lessonId: string; subject?: string }>();
  return <LessonScreen lessonId={lessonId} subject={subjectFromParam(subject)} />;
}
