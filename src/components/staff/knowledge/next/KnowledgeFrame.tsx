"use client";

import { PageShell, SectionTabs } from "@/components/kit";

const TABS = [
  { key: "library", label: "Материалы", href: "/knowledge" },
  { key: "facts", label: "Факты", href: "/knowledge?section=facts" },
  { key: "documents", label: "Документы", href: "/knowledge?section=documents" },
] as const;

/**
 * Рамка «Базы знаний» в одну линию: заголовок, разделы плашкой, поиск и «Создать» (вид выбран 28.12.2026). Поиск и действия есть
 * только у «Материалов»; у «Фактов» и «Документов» свои инструменты внутри раздела.
 */
export function KnowledgeFrame({ section, search, actions, children }: Readonly<{
  section: "facts" | "documents" | null;
  search?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}>) {
  return (
    <PageShell
      title="База знаний"
      testId="v3-knowledge-next"
      look="soft"
      help="Папки, страницы и файлы компании — в «Материалах», там же клиентская база, сырой архив и доступы. Проверенные факты для ИИ-агентов — в «Фактах», файлы компании и студентов — в «Документах»."
      toolbar={(
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <SectionTabs label="Материалы, факты, документы" value={section ?? "library"} tabs={TABS} look="segments" />
          {search}
        </div>
      )}
      actions={actions}
    >
      {children}
    </PageShell>
  );
}
