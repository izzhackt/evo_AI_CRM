/** Итог перемещения над доской: отказ виден всем и называет лида; подтверждение — только читалке, карточка и так на новом месте. */
export function MoveNotices({ error, done }: Readonly<{ error: string | null; done: string | null }>) {
  return (
    <>
      {error ? (
        <p role="alert" data-testid="v3-pipeline-move-error" className="t-body-compact break-words rounded-card border border-danger bg-danger-weak px-4 py-2 text-danger">{error}</p>
      ) : null}
      <p role="status" className="sr-only" data-testid="v3-pipeline-move-done">{done}</p>
    </>
  );
}
