// Строки среза «Учёба» (M5), которых нет в общих словарях веба (csca, english, tests,
// professions). Подключаются в mobile-strings.ts одной строкой-спредом. KY: needs native proofreading.

export const LEARN_RU = {
  "learn.back": "Назад",
  "learn.testExitTitle": "Выйти из теста?",
  "learn.testExitBody": "Таймер продолжит идти, ответы сохранены. Вернуться можно с экрана CSCA.",
  "learn.testExitUnsent": "Нет связи: последние ответы ещё не отправлены. Если выйти сейчас, они могут потеряться.",
  "learn.testExitStay": "Остаться",
  "learn.testExitLeave": "Выйти",
  // Тексты теста на время без слов веба «в другой вкладке» и «Обновите страницу» (в приложении вкладок и страниц нет).
  "learn.testConflict": "Попытка изменилась на другом устройстве. Показаны сохранённые ответы.",
  "learn.testRejected": "Ответ не принят. Откройте тест заново.",
  "learn.navOpen": "Все задания",
  "learn.navClose": "Закрыть",
  // Навигатор по заданиям: у длинного теста лента в один ряд и кнопка, раскрывающая полную сетку (на вебе сетка всегда целиком).
  "learn.navCollapse": "Свернуть",
  // Завершённая попытка без итога или разбора: не «Ответ не принят» (ответа никто не отправлял) и не «Обновите страницу».
  "learn.testNoResult": "Итог этой попытки сейчас недоступен. Откройте его позже.",
  "learn.finishTitle": "Завершить тест?",
  "learn.retry": "Повторить",
  "learn.licensesTitle": "Лицензии и источники",
  "learn.licensesOpen": "Лицензии и источники",
  "learn.licenseMathjax": "MathJax, Apache-2.0: набор формул в уроках и заданиях.",
  "learn.licensePhotos": "Фото кампусов: Pexels, лицензия Pexels.",
  "learn.licenseFonts": "Шрифты Golos Text и JetBrains Mono: SIL OFL 1.1.",
  "learn.licenseOnet": "Карточки профессий: O*NET, CC BY 4.0.",
  "learn.licenseTests": "Опросники ORVIS и IPIP: CC BY 4.0.",
  "learn.sessionsOpen": "Все сессии",
  "learn.reviewOpen": "Повторить ошибки",
  "learn.topicOpen": "Открыть",
  "learn.noLessons": "Уроков пока нет",
  "learn.stagesHeading": "План до экзамена",
  "learn.stageFoundation": "Основа: темы и уроки",
  "learn.stageIntensify": "Слабые места и задания на время",
  "learn.stageSprint": "Полные пробные тесты",
  "learn.stageNote": "Ориентир EVO, не требование экзамена.",
  "learn.daysToExam": "До экзамена дней: {count}",
  "learn.examPast": "Эта сессия уже прошла",
  "learn.aboutShow": "Об экзамене",
  "learn.aboutHide": "Скрыть",
  "learn.shortAnswer": "Ваш ответ",
  "learn.check": "Проверить",
  "learn.next": "Далее",
  "learn.finishLesson": "Завершить урок",
  "learn.lessonNotFound": "Урок не найден",
  // Тексты урока и практики без слов веба «в другой вкладке» и «Обновите страницу» (в приложении вкладок и страниц нет).
  "learn.lessonConflict": "Попытка изменилась на другом устройстве. Загрузите сохранённую.",
  "learn.lessonAlreadyAnswered": "Это задание уже отвечено на другом устройстве.",
  "learn.lessonRejected": "Ответ не принят. Откройте задание заново.",
  "learn.progressLabel": "Пройдено {done} из {total}",
  "learn.reviewMistakes": "Повторить ошибки",
  // Тексты «Ошибок» без слов веба «Обновите страницу» (в приложении страниц нет).
  "learn.reviewNotDue": "Срок этого задания ещё не наступил. Откройте повторение заново.",
  "learn.reviewRejected": "Ответ не принят. Откройте повторение заново.",
  "learn.testsHistory": "История",
  "learn.attemptOpen": "Открыть результат",
  "learn.timeLeft": "Осталось {time}",
  "learn.ariaFlagOn": "Отмечено «Вернуться позже»",
  "learn.ruleClock": "Таймер идёт, даже если закрыть приложение.",
  "learn.figureOpen": "Открыть крупнее",
  "learn.figureClose": "Закрыть",
} as const;

export type LearnStringKey = keyof typeof LEARN_RU;

export const LEARN_KY: Readonly<Record<LearnStringKey, string>> = {
  "learn.back": "Артка",
  "learn.testExitTitle": "Тесттен чыгасызбы?",
  "learn.testExitBody": "Таймер иштей берет, жооптор сакталган. CSCA экранынан кайра кире аласыз.",
  "learn.testExitUnsent": "Байланыш жок: акыркы жооптор жөнөтүлө элек. Азыр чыксаңыз, алар жоголушу мүмкүн.", // KY: needs native proofreading
  "learn.testExitStay": "Калуу",
  "learn.testExitLeave": "Чыгуу",
  "learn.testConflict": "Аракет башка түзмөктө өзгөрдү. Сакталган жооптор көрсөтүлдү.", // KY: needs native proofreading
  "learn.testRejected": "Жооп кабыл алынган жок. Тестти кайра ачыңыз.", // KY: needs native proofreading
  "learn.navOpen": "Бардык тапшырмалар",
  "learn.navClose": "Жабуу",
  "learn.navCollapse": "Жыйыштыруу", // KY: needs native proofreading
  "learn.testNoResult": "Бул аракеттин жыйынтыгы азыр жеткиликсиз. Аны кийинчерээк ачыңыз.", // KY: needs native proofreading
  "learn.finishTitle": "Тестти бүтүрөсүзбү?",
  "learn.retry": "Кайталоо",
  "learn.licensesTitle": "Лицензиялар жана булактар",
  "learn.licensesOpen": "Лицензиялар жана булактар",
  "learn.licenseMathjax": "MathJax, Apache-2.0: сабактардагы жана тапшырмалардагы формулалар.",
  "learn.licensePhotos": "Кампус сүрөттөрү: Pexels, Pexels лицензиясы.",
  "learn.licenseFonts": "Golos Text жана JetBrains Mono шрифттери: SIL OFL 1.1.",
  "learn.licenseOnet": "Кесип карталары: O*NET, CC BY 4.0.",
  "learn.licenseTests": "ORVIS жана IPIP сурамжылоолору: CC BY 4.0.",
  "learn.sessionsOpen": "Бардык сессиялар",
  "learn.reviewOpen": "Каталарды кайталоо",
  "learn.topicOpen": "Ачуу",
  "learn.noLessons": "Азырынча сабактар жок",
  "learn.stagesHeading": "Экзаменге чейинки план",
  "learn.stageFoundation": "Негиз: темалар жана сабактар",
  "learn.stageIntensify": "Алсыз жерлер жана убакытка тапшырмалар",
  "learn.stageSprint": "Толук сынамык тесттер",
  "learn.stageNote": "EVO багыты, экзамендин талабы эмес.",
  "learn.daysToExam": "Экзаменге чейин күн: {count}",
  "learn.examPast": "Бул сессия өтүп кетти",
  "learn.aboutShow": "Экзамен жөнүндө",
  "learn.aboutHide": "Жашыруу",
  "learn.shortAnswer": "Жообуңуз",
  "learn.check": "Текшерүү",
  "learn.next": "Кийинки",
  "learn.finishLesson": "Сабакты бүтүрүү",
  "learn.lessonNotFound": "Сабак табылган жок",
  "learn.lessonConflict": "Аракет башка түзмөктө өзгөрдү. Сакталганын жүктөңүз.", // KY: needs native proofreading
  "learn.lessonAlreadyAnswered": "Бул тапшырмага башка түзмөктө жооп берилген.", // KY: needs native proofreading
  "learn.lessonRejected": "Жооп кабыл алынган жок. Тапшырманы кайра ачыңыз.", // KY: needs native proofreading
  "learn.progressLabel": "Өтүлдү {done} / {total}",
  "learn.reviewMistakes": "Каталарды кайталоо",
  "learn.reviewNotDue": "Бул тапшырманын мөөнөтү азырынча келе элек. Кайталоону кайра ачыңыз.", // KY: needs native proofreading
  "learn.reviewRejected": "Жооп кабыл алынган жок. Кайталоону кайра ачыңыз.", // KY: needs native proofreading
  "learn.testsHistory": "Тарых",
  "learn.attemptOpen": "Жыйынтыкты ачуу",
  "learn.timeLeft": "Калды {time}",
  "learn.ariaFlagOn": "«Кийин кайтуу» деп белгиленген",
  "learn.ruleClock": "Таймер колдонмону жапсаңыз да иштей берет.",
  "learn.figureOpen": "Чоңойтуп ачуу",
  "learn.figureClose": "Жабуу",
};
