import { HelpTip } from "@/components/kit/HelpTip";

import styles from "./team-chat.module.css";

const HELP = "Каналы команды и переписка: новые сообщения приходят сами. Своё сообщение можно изменить или удалить в «⋯» у сообщения.";

/** Единственный `h1` страницы «Командный чат»: сверху колонки каналов, как «WhatsApp» (отдельной шапки страницы нет). */
export function TeamChatHeading() {
  return (
    <div className={styles.heading}>
      <h1 className="t-section text-fg">Командный чат</h1>
      <HelpTip label="Пояснение: Командный чат">{HELP}</HelpTip>
    </div>
  );
}
