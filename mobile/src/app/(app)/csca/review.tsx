import { useLocalSearchParams } from "expo-router";

import { CscaReviewScreen } from "@/features/learning/csca/CscaReviewScreen";
import { subjectFromParam } from "@/features/learning/csca/routes";

export default function CscaReviewRoute() {
  const { subject } = useLocalSearchParams<{ subject?: string }>();
  return <CscaReviewScreen subject={subjectFromParam(subject)} />;
}
