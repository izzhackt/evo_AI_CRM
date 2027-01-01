// Пароли и коды доступа в письмах не сохраняются (план §6.2.3, как при загрузке архива): оригинал остаётся в Gmail.
const HIDDEN = "[скрыто]";

const LABEL = "(?:пароль|password|passwd|pwd|passcode|пин(?:-?код)?|pin(?:[ -]?code)?"
  + "|код (?:доступа|подтверждения|активации|безопасности|входа|для входа)|код из (?:смс|sms)|ваш код|your code"
  + "|одноразовый код|(?:access|verification|security|activation|confirmation|one[- ]time|login) code|otp|secret key)";
/** До трёх слов между подписью и разделителем: «пароль для входа: …», «password for your account is …». */
const GAP = "(?:[ \\t]{1,3}[\\p{L}-]{1,20}){0,3}";
/** «Пароль: abc», «password is abc», «код доступа — 1234». Слово после разделителя считается секретом. */
const LABELLED = new RegExp(
  `(?<![\\p{L}\\p{N}])(${LABEL}${GAP})(\\s*[:=：]\\s*|\\s*(?:—|–| - | is | это )\\s*)([^\\s,;]{3,})`, "giu");
/** «Ваш код подтверждения 482913». */
const NUMBERED = new RegExp(`(?<![\\p{L}\\p{N}])(${LABEL})(\\s+)(\\d{4,10})(?![\\p{N}])`, "giu");
/** Пароль или код в китайском письме: «密码：abc123». Значение только из латиницы и знаков, чтобы не скрыть прозу. */
const CHINESE = /(密码|验证码|口令)(\s*(?:是|为)?\s*[:：]?\s*)([A-Za-z0-9!@#$%^&*._-]{4,})/gu;
/** Ссылки сброса пароля и входа: значение параметра — тоже секрет. */
const LINKED = /([?&](?:token|password|passwd|pwd|otp|secret|code|activation|reset)=)([^&\s"'<>]{6,})/giu;
const PROSE = new Set(["please", "the", "your", "not", "to", "will", "can", "are", "has", "was", "sent", "below", "above",
  "required", "reset", "protected", "changed", "expired", "here", "same", "на", "не", "в", "и", "мы", "вы", "будет", "был"]);

export function maskSecrets(text: string): string {
  return text
    .replace(LABELLED, (all, label: string, separator: string, value: string) =>
      PROSE.has(value.toLowerCase().replace(/[.:!?]+$/u, "")) ? all : `${label}${separator}${HIDDEN}`)
    .replace(NUMBERED, (_all, label: string, space: string) => `${label}${space}${HIDDEN}`)
    .replace(CHINESE, (_all, label: string, separator: string) => `${label}${separator}${HIDDEN}`)
    .replace(LINKED, `$1${HIDDEN}`);
}
