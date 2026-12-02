// Какие тесты видны в СПИСКАХ «Тестов» приложения: блок «Тесты» на «Учёбе», страница «Все тесты» (и «Профиль → Тесты», он ведёт туда же).
// Профориентация (тест интересов ORVIS, `orvis92`) живёт только в «Профессиях» во вкладке «Ещё»: замечание владельца 02.12.2026
// («пусть остаётся только в «Ещё», где «Профессии»»); на вопрос, убрать ли её и из «Все тесты», хотя при включённой Эви «Профессии»
// показывают Эви вместо карточки теста и к тесту тогда не добраться, владелец ответил «да, исправь это» (03.12.2026).
// Скрыт только СПИСОК. Сам тест (`/tests/orvis92` с «Профессий», карточка и результат там же, «Подходят вам») читает каталог целиком
// (`useAssessmentCatalog`) и не меняется; на сайте кабинета профориентация в списке тестов остаётся (паритет - отдельная задача).
import type { AssessmentCatalog, StudentAssessmentKey } from "@web/lib/student-assessment-contract";

export const LIST_HIDDEN_TESTS: readonly StudentAssessmentKey[] = ["orvis92"];

/** Каталог без скрытых из списков тестов и их попыток (вход не меняется). */
export function visibleCatalog(catalog: AssessmentCatalog): AssessmentCatalog {
  return {
    ...catalog,
    instruments: catalog.instruments.filter((instrument) => !LIST_HIDDEN_TESTS.includes(instrument.instrumentKey)),
    attempts: catalog.attempts.filter((attempt) => !LIST_HIDDEN_TESTS.includes(attempt.instrumentKey)),
  };
}
