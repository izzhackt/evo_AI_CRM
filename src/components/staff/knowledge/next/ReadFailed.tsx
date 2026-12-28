import { EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";

/** Чтение не удалось: причина словами и «Повторить» — на месте того, что не прочиталось. */
export function ReadFailed({ text, onRetry, testId }: Readonly<{ text: string; onRetry: () => void; testId?: string }>) {
  return <div role="alert" data-testid={testId}><EmptyState tone="danger" title={text} action={<Button variant="outline" onClick={onRetry}>Повторить</Button>} /></div>;
}
