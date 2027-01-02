import { useLocalSearchParams } from "expo-router";

import { CscaProgressScreen } from "@/features/learning/csca/CscaProgressScreen";
import { subjectFromParam } from "@/features/learning/csca/routes";

export default function CscaProgressRoute() {
  const { subject } = useLocalSearchParams<{ subject?: string }>();
  return <CscaProgressScreen subject={subjectFromParam(subject)} />;
}
