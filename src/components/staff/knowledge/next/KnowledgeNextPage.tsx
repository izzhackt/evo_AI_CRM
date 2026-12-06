"use client";

import { PageShell, SectionTabs } from "@/components/kit";

import { KnowledgeNextLibrary } from "./KnowledgeNextLibrary";

const TABS = [
  { key: "library", label: "Материалы", href: "/knowledge" },
  { key: "facts", label: "Факты", href: "/knowledge?section=facts" },
  { key: "documents", label: "Документы", href: "/knowledge?section=documents" },
  { key: "snippets", label: "Шаблоны ответов", href: "/knowledge?section=snippets" },
] as const;

/**
 * «База знаний» в новом виде: `PageShell`, вкладки-ссылки разделов (`SectionTabs`: материалы, факты, документы, шаблоны ответов) и
 * содержимое раздела. «Материалы» рисует `KnowledgeNextLibrary`; «Факты», «Документы» и «Шаблоны ответов» страница читает на сервере и
 * отдаёт как `children`. «Факты» (то, что агенты читают инструментом `get_company_facts`) переехали сюда из «Настроек» 07.12.2026 и стоят
 * сразу за «Материалами»: страница по-прежнему открывается на «Материалах».
 * Права (только администратор) и адреса (`section`, `area`, `folder`, `item`, `view`) прежние.
 */
export function KnowledgeNextPage({ commandScope, section, children }: Readonly<{
  commandScope: string;
  section: "facts" | "documents" | "snippets" | null;
  children?: React.ReactNode;
}>) {
  return (
    <PageShell
      title="База знаний"
      testId="v3-knowledge-next"
      help="Внутренняя и клиентская база, сырой архив и доступы — в «Материалах»; проверенные факты компании для ИИ-агентов — в «Фактах»; файлы компании и студентов — в «Документах»; готовые ответы для чатов — в «Шаблонах ответов». Поиск идёт по всей базе."
    >
      <SectionTabs label="Материалы, факты, документы, шаблоны ответов" value={section ?? "library"} tabs={TABS} />
      {section ? children : <KnowledgeNextLibrary commandScope={commandScope} />}
    </PageShell>
  );
}
