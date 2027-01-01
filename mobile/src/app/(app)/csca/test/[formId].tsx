import { useLocalSearchParams } from "expo-router";

import { subjectFromParam } from "@/features/learning/csca/routes";
import { TestScreen } from "@/features/learning/test-runner/TestScreen";

// `attempt` открывает итог завершённой попытки (как веб `?attempt=`).
export default function CscaTestRoute() {
  const { formId, attempt, subject } = useLocalSearchParams<{ formId: string; attempt?: string; subject?: string }>();
  return <TestScreen formId={formId} attemptId={attempt ?? null} subject={subjectFromParam(subject)} />;
}
