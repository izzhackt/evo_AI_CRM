import type { Locale } from "../i18n-data.ts";
import { studyCountryDirection } from "../study-countries.ts";

import type { DocumentKindCode } from "./document-catalog.ts";
import { CN_DOCUMENT_GUIDES, type CountryDocumentGuide } from "./document-guides-cn.ts";
import { DOCUMENT_SAMPLE_SETS } from "./document-sample-sets.ts";

/**
 * Справка «что это за документ» для кабинета студента.
 *
 * TODO(staff-edit): перенести каталог в таблицу `platform.document_type_guides`,
 * ключ — тот же `typeKey`, что у классификации файла (миграция 348:
 * passport, attestat, language_certificate, application_form, …).
 * Сейчас таблица была бы пустой формой: строки, которые видит студент, — это
 * свободные пункты дела (`document_slots.display_label`, миграция 338),
 * у них `requirement_id` и `requirement_key` обычно пустые. Колонка на
 * `document_requirements` эти пункты не покроет. Редактора для сотрудников
 * ещё нет, а чтение студента идёт через отдельные SECURITY DEFINER-функции,
 * не через прямой SELECT. Каталог ниже собран так, чтобы экран не менять,
 * когда появится таблица и RLS: тот же ключ, те же поля, RU и KY.
 *
 * Тексты — общие подсказки, не правила конкретного вуза. KY ждёт вычитки
 * носителем языка.
 */

export const DOCUMENT_GUIDE_TYPES = [
  "passport",
  "photo",
  "attestat",
  "language_certificate",
  "application_form",
  "payment_receipt",
  "contract",
  "study_certificate",
  "police_certificate",
  "medical",
  "bank_statement",
  "motivation_letter",
  "recommendation_letter",
  "birth_certificate",
  "csca_result",
  "parents_documents",
  "parental_consent",
] as const satisfies readonly DocumentKindCode[];

export type DocumentGuideType = (typeof DOCUMENT_GUIDE_TYPES)[number];

type GuideCopy = Readonly<{
  description: string;
  where: readonly [string, string, string];
  requirements: string;
  mistakes: string;
}>;

type GuidePin = Readonly<{
  n: 1 | 2 | 3;
  /** Проценты от левого верхнего угла образца. */
  x: number;
  y: number;
  legend: Readonly<{ ru: string; ky: string }>;
}>;

type DocumentGuide = Readonly<{
  typeKey: DocumentGuideType;
  /** Точные подписи после normalizeDocumentLabel, RU и KY. */
  labels: readonly string[];
  /**
   * Стабильные ключи: requirement_key шаблона, вид классификации (348)
   * и виды файлов дела (`contract`, `receipt`, `pending_receipt`).
   */
  keys: readonly string[];
  sampleSrc: string;
  pins: readonly GuidePin[];
  ru: GuideCopy;
  ky: GuideCopy;
}>;

const SAMPLE = "/portal/document-samples";

const GUIDES: readonly DocumentGuide[] = [
  {
    typeKey: "passport",
    labels: [
      "загранпаспорт",
      "паспорт",
      "passport",
      "чет өлкөлүк паспорт",
      "паспорт (чет өлкөлүк)",
    ],
    keys: ["passport", "evo.passport.v1"],
    sampleSrc: `${SAMPLE}/passport.svg`,
    pins: [
      { n: 1, x: 18, y: 48, legend: { ru: "Разворот с фото", ky: "Сүрөтү бар бет" } },
      { n: 2, x: 86, y: 78, legend: { ru: "Срок действия", ky: "Мөөнөтү" } },
      { n: 3, x: 70, y: 90, legend: { ru: "Без бликов", ky: "Жарык таксыз" } },
    ],
    ru: {
      description: "Разворот с фото и данными: фамилия, имя, номер, даты выдачи и окончания срока. По нему сверяют личность.",
      where: [
        "Оформите загранпаспорт в ЦОН или паспортном столе",
        "Сфотографируйте разворот с фото, не обложку",
        "Проверьте срок действия: какой запас нужен, скажет куратор",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · цветной разворот, без бликов",
      mistakes: "Не загружайте только обложку и не закрывайте углы пальцем или бликом.",
    },
    ky: {
      description: "Сүрөтү жана маалыматы бар бет: фамилия, ат, номер, берилген жана бүткөн күнү. Ушул бет менен адамды текшеришет.",
      where: [
        "Чет өлкөлүк паспортту ЦОНдон же паспорт столунан алыңыз",
        "Мукабасын эмес, сүрөтү бар бетти сүрөткө тартыңыз",
        "Мөөнөтүн текшериңиз: канча запас керек экенин куратор айтат",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · түстүү бет, жарык таксыз",
      mistakes: "Мукабасын гана жүктөбөңүз жана бурчтарын манжа же жарык так менен жаппаңыз.",
    },
  },
  {
    typeKey: "photo",
    labels: ["фото", "фотография", "photo", "сүрөт", "цветное фото"],
    keys: ["photo", "evo.photo.v1"],
    sampleSrc: `${SAMPLE}/photo.svg`,
    pins: [
      { n: 1, x: 50, y: 42, legend: { ru: "Лицо по центру", ky: "Жүз ортодо" } },
      { n: 2, x: 22, y: 22, legend: { ru: "Белый фон", ky: "Ак фон" } },
      { n: 3, x: 78, y: 70, legend: { ru: "Без фильтров", ky: "Чыпкасыз" } },
    ],
    ru: {
      description: "Цветное фото как на документы: лицо анфас, белый фон, уши открыты. Размер для вашей страны скажет куратор.",
      where: [
        "Сфотографируйтесь в фотосалоне на белом фоне",
        "Без очков и головного убора, уши открыты, выражение спокойное",
        "Попросите у фотографа и электронную версию",
      ],
      requirements: "JPG или PNG · до 25 МБ · цветное, без фильтров",
      mistakes: "Не обрезайте лицо и не накладывайте фильтры.",
    },
    ky: {
      description: "Документке тарткандай түстүү сүрөт: жүз түз, фон ак, кулак ачык. Өлкөңүз үчүн өлчөмдү куратор айтат.",
      where: [
        "Фотосалондо ак фондо тартылыңыз",
        "Көз айнексиз жана баш кийимсиз, кулак ачык, жүз тынч",
        "Фотографтан электрондук нускасын да сураңыз",
      ],
      requirements: "JPG же PNG · 25 МБга чейин · түстүү, чыпкасыз",
      mistakes: "Жүздү кесип салбаңыз жана чыпка колдонбоңуз.",
    },
  },
  {
    typeKey: "attestat",
    labels: [
      "аттестат или транскрипт",
      "аттестат / диплом",
      "аттестат",
      "диплом",
      "транскрипт",
      "аттестат же транскрипт",
    ],
    keys: ["attestat", "transcript"],
    sampleSrc: `${SAMPLE}/attestat.svg`,
    pins: [
      { n: 1, x: 32, y: 28, legend: { ru: "Имя как в паспорте", ky: "Паспорттогудай ат" } },
      { n: 2, x: 62, y: 58, legend: { ru: "Оценки", ky: "Баалар" } },
      { n: 3, x: 80, y: 82, legend: { ru: "Печать", ky: "Мөөр" } },
    ],
    ru: {
      description: "Документ об образовании: аттестат, диплом или транскрипт с оценками. Вуз смотрит предметы и оценки.",
      where: [
        "Возьмите оригинал в школе, колледже или вузе",
        "Отсканируйте все страницы, где есть оценки",
        "Если учёба ещё идёт — текущие оценки, как скажет куратор",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · все страницы с оценками",
      mistakes: "Не обрезайте печати и не присылайте только обложку.",
    },
    ky: {
      description: "Билим тууралуу документ: аттестат, диплом же баалары бар транскрипт. Университет сабактарды жана бааларды карат.",
      where: [
        "Түп нускасын мектептен, колледжден же жогорку окуу жайдан алыңыз",
        "Баалары бар барактардын баарын сканерлеңиз",
        "Окуу уланып жатса — учурдагы баалар, куратор айткандай",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · баалары бар барактар",
      mistakes: "Мөөрлөрдү кесип салбаңыз жана мукабасын гана жибербеңиз.",
    },
  },
  {
    typeKey: "language_certificate",
    labels: [
      "сертификат по языку (ielts, toefl), если есть",
      "сертификат по языку (ielts, toefl)",
      "сертификат по языку (hsk, ielts или toefl)",
      "toefl",
      "ielts",
      "тил боюнча сертификат",
    ],
    keys: ["language_certificate"],
    sampleSrc: `${SAMPLE}/language-score.svg`,
    pins: [
      { n: 1, x: 42, y: 36, legend: { ru: "Имя как в паспорте", ky: "Паспорттогудай ат" } },
      { n: 2, x: 84, y: 36, legend: { ru: "Дата теста", ky: "Тесттин күнү" } },
      { n: 3, x: 88, y: 72, legend: { ru: "Общий балл", ky: "Жалпы балл" } },
    ],
    ru: {
      description: "Официальный отчёт языкового теста: IELTS, TOEFL iBT или HSK. Обычно смотрят общий балл и иногда баллы по частям.",
      where: [
        "Запишитесь на тест у организатора: IELTS — в центре IELTS, TOEFL — на ets.org, HSK — в центре HSK",
        "Результат приходит в личный кабинет; у HSK ждать до месяца — сдавайте с запасом",
        "Скачайте PDF и при необходимости отправьте баллы в вуз",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · часто просят отчёт не старше 2 лет",
      mistakes: "Не отправляйте обрезанный скриншот. Подойдёт ли старый отчёт, скажет куратор.",
    },
    ky: {
      description: "Тил тестинин расмий отчёту: IELTS, TOEFL iBT же HSK. Көбүнчө жалпы баллды, кээде бөлүктөр боюнча баллды карашат.",
      where: [
        "Тестке уюштуруучудан жазылыңыз: IELTS — IELTS борбору, TOEFL — ets.org, HSK — HSK борбору",
        "Жыйынтык жеке кабинетке келет; HSKда бир айга чейин күтүүгө туура келет — убакыт калтырып тапшырыңыз",
        "PDF жүктөп алыңыз жана керек болсо баллды университетке жөнөтүңүз",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · көбүнчө 2 жылдан эски эмес отчёт сурашат",
      mistakes: "Кесилген скриншотту жөнөтпөңүз. Эски отчёт жарайбы, куратор айтат.",
    },
  },
  {
    typeKey: "application_form",
    labels: [
      "анкета / заявление",
      "анкета",
      "заявление",
      "анкета / арыз",
      "арыз",
    ],
    keys: ["application_form"],
    sampleSrc: `${SAMPLE}/application-form.svg`,
    pins: [
      { n: 1, x: 38, y: 34, legend: { ru: "Имя как в паспорте", ky: "Паспорттогудай ат" } },
      { n: 2, x: 62, y: 58, legend: { ru: "Программа", ky: "Программа" } },
      { n: 3, x: 78, y: 84, legend: { ru: "Подпись", ky: "Кол" } },
    ],
    ru: {
      description: "Анкета или заявление, которое просит вуз или EVO: личные данные и выбранная программа.",
      where: [
        "Бланк даёт куратор или кабинет вуза",
        "Заполните имя так же, как в паспорте",
        "Подпишите, если на бланке есть место для подписи",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · все страницы бланка",
      mistakes: "Не оставляйте пустыми обязательные поля и не подписывайте чужим именем.",
    },
    ky: {
      description: "Университет же EVO сураган анкета же арыз: жеке маалымат жана тандаган программа.",
      where: [
        "Бланкты куратор же университеттин кабинети берет",
        "Атты паспорттогудай жазыңыз",
        "Кол коюучу жер болсо, кол коюңуз",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · бланктын бардык барактары",
      mistakes: "Милдеттүү талааларды бош калтырбаңыз жана башканын атынан кол койбоңуз.",
    },
  },
  {
    typeKey: "payment_receipt",
    labels: ["чек об оплате", "чек", "квитанция", "төлөм чеги", "квитанция об оплате"],
    keys: ["payment_receipt", "receipt", "pending_receipt"],
    sampleSrc: `${SAMPLE}/payment-receipt.svg`,
    pins: [
      { n: 1, x: 40, y: 32, legend: { ru: "Получатель", ky: "Алуучу" } },
      { n: 2, x: 78, y: 32, legend: { ru: "Дата", ky: "Күнү" } },
      { n: 3, x: 72, y: 70, legend: { ru: "Сумма", ky: "Сумма" } },
    ],
    ru: {
      description: "Чек или квитанция об оплате: видно, кому, когда и за что заплатили. Сумму сверяет куратор.",
      where: [
        "Сохраните чек из банка или приложения сразу после оплаты",
        "На чеке должны быть дата, получатель и сумма",
        "Если такой строки нет в списке, куратор скажет, куда его положить",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · чек целиком, без обрезки",
      mistakes: "Не закрывайте сумму и дату и не присылайте только экран «успешно».",
    },
    ky: {
      description: "Төлөм чеги же квитанция: кимге, качан жана эмне үчүн төлөнгөнү көрүнөт. Сумманы куратор текшерет.",
      where: [
        "Төлөгөндөн кийин банктын же тиркеменин чегин сактаңыз",
        "Чекте күнү, алуучу жана сумма көрүнүшү керек",
        "Мындай сап тизмеде жок болсо, кайда коюуну куратор айтат",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · чек бүтүн, кесилбеген",
      mistakes: "Сумма менен күндү жаппаңыз жана «ийгиликтүү» деген гана экранды жибербеңиз.",
    },
  },
  {
    typeKey: "contract",
    labels: ["договор", "келишим"],
    keys: ["contract"],
    sampleSrc: `${SAMPLE}/contract.svg`,
    pins: [
      { n: 1, x: 36, y: 30, legend: { ru: "Стороны", ky: "Тараптар" } },
      { n: 2, x: 78, y: 30, legend: { ru: "Номер", ky: "Номери" } },
      { n: 3, x: 70, y: 82, legend: { ru: "Подпись", ky: "Кол" } },
    ],
    ru: {
      description: "Договор с EVO. В разделе «Договор и чеки» файл только для просмотра: новую версию добавляет команда EVO.",
      where: [
        "Договор готовит команда EVO",
        "Прочитайте его перед подписанием",
        "Куда положить подписанный скан, если его просят, скажет куратор",
      ],
      requirements: "PDF · до 25 МБ · все страницы",
      mistakes: "Не подписывайте пустой бланк и не закрывайте номер договора.",
    },
    ky: {
      description: "EVO менен келишим. «Келишим жана чектер» бөлүмүндө файл көрүү үчүн: жаңы версиясын EVO командасы кошот.",
      where: [
        "Келишимди EVO командасы даярдайт",
        "Кол коюудан мурун окуп чыгыңыз",
        "Кол коюлган сканды кайда коюуну, керек болсо, куратор айтат",
      ],
      requirements: "PDF · 25 МБга чейин · бардык барактар",
      mistakes: "Бош бланкка кол койбоңуз жана келишимдин номерин жаппаңыз.",
    },
  },
  {
    typeKey: "study_certificate",
    labels: ["справка с места учебы", "окуу жайынан маалымкат"],
    keys: ["study_certificate"],
    sampleSrc: `${SAMPLE}/study-certificate.svg`,
    pins: [
      { n: 1, x: 40, y: 36, legend: { ru: "Учебное заведение", ky: "Окуу жайы" } },
      { n: 2, x: 78, y: 36, legend: { ru: "Дата", ky: "Күнү" } },
      { n: 3, x: 72, y: 80, legend: { ru: "Печать", ky: "Мөөр" } },
    ],
    ru: {
      description: "Справка из школы или вуза, где вы учитесь сейчас. Какой бланк подойдёт, скажет куратор.",
      where: [
        "Попросите справку в канцелярии учебного заведения",
        "На ней должны быть дата и печать",
        "Точный бланк назовёт куратор",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · с печатью и датой",
      mistakes: "Не отправляйте справку без печати и с нечитаемой датой.",
    },
    ky: {
      description: "Азыр окуп жаткан мектептен же жогорку окуу жайдан маалымкат. Кайсы бланк жарай турганын куратор айтат.",
      where: [
        "Окуу жайдын канцеляриясынан сураңыз",
        "Күнү жана мөөрү көрүнүшү керек",
        "Так бланкты куратор айтат",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · мөөрү жана күнү менен",
      mistakes: "Мөөрү жок жана күнү окулбаган баракты жибербеңиз.",
    },
  },
  {
    typeKey: "police_certificate",
    labels: ["справка о несудимости", "соттолбогондук тууралуу маалымкат"],
    keys: ["police_certificate"],
    sampleSrc: `${SAMPLE}/police-certificate.svg`,
    pins: [
      { n: 1, x: 40, y: 38, legend: { ru: "Имя", ky: "Аты-жөнү" } },
      { n: 2, x: 78, y: 38, legend: { ru: "Дата", ky: "Күнү" } },
      { n: 3, x: 74, y: 78, legend: { ru: "Печать", ky: "Мөөр" } },
    ],
    ru: {
      description: "Справка о несудимости. Насколько свежей она должна быть, скажет куратор — срок здесь не задан.",
      where: [
        "Получите справку в ЦОН или уполномоченной службе",
        "Попросите свежий экземпляр",
        "Срок годности уточните у куратора",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · страница целиком",
      mistakes: "Не отправляйте справку без печати и с обрезанными краями.",
    },
    ky: {
      description: "Соттолбогондугу тууралуу маалымкат. Канчалык жаңы болушу керек экенин куратор айтат — мөөнөт бул жерде бекитилген эмес.",
      where: [
        "Маалымкатты ЦОНдон же ыйгарым укуктуу кызматтан алыңыз",
        "Жаңы нускасын сураңыз",
        "Жарактуу мөөнөтүн куратор менен тактаңыз",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · барак бүтүн",
      mistakes: "Мөөрү жок жана четтери кесилген маалымкатты жибербеңиз.",
    },
  },
  {
    typeKey: "medical",
    labels: ["медицинская справка", "медициналык маалымкат"],
    keys: ["medical"],
    sampleSrc: `${SAMPLE}/medical.svg`,
    pins: [
      { n: 1, x: 38, y: 36, legend: { ru: "Имя", ky: "Аты-жөнү" } },
      { n: 2, x: 76, y: 36, legend: { ru: "Дата", ky: "Күнү" } },
      { n: 3, x: 72, y: 80, legend: { ru: "Печать", ky: "Мөөр" } },
    ],
    ru: {
      description: "Медицинская справка. Какой бланк и какие осмотры нужны, скажет куратор — это не общий медицинский стандарт.",
      where: [
        "Узнайте бланк у куратора",
        "Пройдите осмотр там, куда он направит",
        "На справке должны быть дата и печать",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · с печатью",
      mistakes: "Не отправляйте пустой бланк и страницу без печати.",
    },
    ky: {
      description: "Медициналык маалымкат. Кайсы бланк жана кайсы текшерүү керек экенин куратор айтат — бул жалпы медициналык стандарт эмес.",
      where: [
        "Бланкты куратордон сураңыз",
        "Текшерүүдөн ал айткан жайда өтүңүз",
        "Маалымкатта күнү жана мөөрү болушу керек",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · мөөрү менен",
      mistakes: "Бош бланкты жана мөөрү жок баракты жибербеңиз.",
    },
  },
  {
    typeKey: "bank_statement",
    labels: ["справка из банка", "банктан маалымкат", "выписка из банка"],
    keys: ["bank_statement"],
    sampleSrc: `${SAMPLE}/bank-statement.svg`,
    pins: [
      { n: 1, x: 36, y: 34, legend: { ru: "Имя владельца", ky: "Ээсинин аты" } },
      { n: 2, x: 78, y: 34, legend: { ru: "Дата", ky: "Күнү" } },
      { n: 3, x: 70, y: 68, legend: { ru: "Остаток", ky: "Калдык" } },
    ],
    ru: {
      description: "Справка или выписка банка об остатке на счёте. Нужную сумму называет куратор.",
      where: [
        "Возьмите выписку в банке или в приложении банка",
        "Должны быть видны ваше имя, дата и остаток",
        "Сумму уточните у куратора",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · страница целиком",
      mistakes: "Не закрывайте имя и остаток и не присылайте чужой счёт.",
    },
    ky: {
      description: "Эсептеги калдык тууралуу банк маалымкаты же көчүрмө. Керектүү сумманы куратор айтат.",
      where: [
        "Көчүрмөнү банктан же банк тиркемесинен алыңыз",
        "Атыңыз, күнү жана калдык көрүнүшү керек",
        "Сумманы куратор менен тактаңыз",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · барак бүтүн",
      mistakes: "Атты жана калдыкты жаппаңыз жана башканын эсебин жибербеңиз.",
    },
  },
  {
    typeKey: "motivation_letter",
    labels: ["мотивационное письмо", "мотивациялык кат"],
    keys: ["motivation_letter"],
    sampleSrc: `${SAMPLE}/motivation-letter.svg`,
    pins: [
      { n: 1, x: 28, y: 28, legend: { ru: "Ваше имя", ky: "Атыңыз" } },
      { n: 2, x: 55, y: 48, legend: { ru: "Программа", ky: "Программа" } },
      { n: 3, x: 72, y: 84, legend: { ru: "Подпись", ky: "Кол" } },
    ],
    ru: {
      description: "Письмо, почему вы выбрали страну, вуз и программу. Структуру подскажет куратор.",
      where: [
        "Напишите письмо сами",
        "Укажите имя и программу",
        "Подпишите, если куратор попросил подпись",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · весь текст",
      mistakes: "Не отправляйте чужое письмо и пустой шаблон.",
    },
    ky: {
      description: "Өлкөнү, университетти жана программаны эмне үчүн тандаганыңыз тууралуу кат. Түзүлүшүн куратор айтат.",
      where: [
        "Катты өзүңүз жазыңыз",
        "Атыңызды жана программаны жазыңыз",
        "Куратор сураса, кол коюңуз",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · текст толугу менен",
      mistakes: "Башка адамдын катын жана бош шаблонду жибербеңиз.",
    },
  },
  {
    typeKey: "recommendation_letter",
    labels: ["рекомендательные письма", "рекомендациялык кат", "рекомендательное письмо"],
    keys: ["recommendation_letter"],
    sampleSrc: `${SAMPLE}/recommendation-letter.svg`,
    pins: [
      { n: 1, x: 34, y: 30, legend: { ru: "Кто пишет", ky: "Ким жазган" } },
      { n: 2, x: 70, y: 78, legend: { ru: "Подпись", ky: "Кол" } },
      { n: 3, x: 78, y: 88, legend: { ru: "Контакт", ky: "Байланыш" } },
    ],
    ru: {
      description: "Письмо от учителя или преподавателя: с подписью и контактом, чтобы письмо можно было проверить.",
      where: [
        "Попросите учителя или преподавателя",
        "В письме должны быть ваше имя и программа",
        "Нужны подпись и контакт автора",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · с подписью",
      mistakes: "Не отправляйте письмо без подписи и без контакта автора.",
    },
    ky: {
      description: "Мугалим же окутуучунун каты: кол жана байланыш менен, катты текшерүүгө болушу үчүн.",
      where: [
        "Мугалимден же окутуучудан сураңыз",
        "Катта атыңыз жана программа болушу керек",
        "Автордун колу жана байланышы керек",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · колу менен",
      mistakes: "Колсуз жана байланышсыз катты жибербеңиз.",
    },
  },
  {
    typeKey: "birth_certificate",
    labels: ["свидетельство о рождении", "туулгандыгы тууралуу күбөлүк"],
    keys: ["birth_certificate"],
    sampleSrc: `${SAMPLE}/birth-certificate.svg`,
    pins: [
      { n: 1, x: 40, y: 40, legend: { ru: "Имя", ky: "Аты-жөнү" } },
      { n: 2, x: 72, y: 52, legend: { ru: "Дата рождения", ky: "Туулган күнү" } },
      { n: 3, x: 78, y: 80, legend: { ru: "Печать", ky: "Мөөр" } },
    ],
    ru: {
      description: "Свидетельство о рождении. Нужно ли оно и нужен ли перевод, скажет куратор.",
      where: [
        "Возьмите свидетельство в ЗАГСе",
        "Отсканируйте страницу, где видны имя и дата",
        "Про перевод спросите куратора",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · страница целиком",
      mistakes: "Не обрезайте углы и не закрывайте имя.",
    },
    ky: {
      description: "Туулгандыгы тууралуу күбөлүк. Керекпи жана котормо керекпи, куратор айтат.",
      where: [
        "Күбөлүктү ЗАГСтан алыңыз",
        "Аты-жөнү жана күнү көрүнгөн бетти сканерлеңиз",
        "Котормо керекпи, куратордон сураңыз",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · барак бүтүн",
      mistakes: "Бурчтарын кесип салбаңыз жана атты жаппаңыз.",
    },
  },
  {
    typeKey: "csca_result",
    labels: ["результаты csca", "результаты csca, для бакалавриата", "csca", "csca жыйынтыгы"],
    keys: ["csca_result"],
    sampleSrc: `${SAMPLE}/csca-result.svg`,
    pins: [
      { n: 1, x: 42, y: 27, legend: { ru: "Имя как в паспорте", ky: "Паспорттогудай ат" } },
      { n: 2, x: 40, y: 49, legend: { ru: "Предметы", ky: "Сабактар" } },
      { n: 3, x: 80, y: 49, legend: { ru: "Баллы", ky: "Баллдар" } },
    ],
    ru: {
      description: "Результаты вступительного экзамена CSCA для бакалавриата Китая: баллы по каждому предмету.",
      where: [
        "Зарегистрируйтесь и сдайте CSCA на csca.cn",
        "Скачайте отчёт с баллами в личном кабинете CSCA",
        "Загрузите отчёт целиком, без обрезки",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · отчёт целиком",
      mistakes: "Не присылайте скриншот части экрана — нужен весь отчёт с именем и баллами.",
    },
    ky: {
      description: "Кытайдын бакалавриатына CSCA кирүү экзаменинин жыйынтыгы: ар бир сабак боюнча балл.",
      where: [
        "csca.cn сайтында катталып, CSCA тапшырыңыз",
        "Баллдары бар отчётту CSCA жеке кабинетинен жүктөп алыңыз",
        "Отчётту кеспей, толугу менен жүктөңүз",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · отчёт толугу менен",
      mistakes: "Экрандын бир бөлүгүнүн скриншотун жибербеңиз — аты жана баллдары бар толук отчёт керек.",
    },
  },
  {
    typeKey: "parents_documents",
    labels: ["паспорта и данные родителей", "ата-эненин паспорттору жана маалыматтары"],
    keys: ["parents_documents"],
    sampleSrc: `${SAMPLE}/parents-documents.svg`,
    pins: [
      { n: 1, x: 26, y: 20, legend: { ru: "Паспорт матери", ky: "Эненин паспорту" } },
      { n: 2, x: 72, y: 20, legend: { ru: "Паспорт отца", ky: "Атанын паспорту" } },
      { n: 3, x: 50, y: 70, legend: { ru: "Контакты и работа", ky: "Байланыш жана иш" } },
    ],
    ru: {
      description: "Копии паспортов обоих родителей и их данные — для анкеты вуза.",
      where: [
        "Сфотографируйте страницу с фото в паспорте каждого родителя",
        "Для каждого напишите куратору ФИО, телефон, e-mail, работу, должность и адрес",
        "Если кто-то из родителей не работает, так и напишите",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · оба паспорта, лучше одним PDF",
      mistakes: "Не забудьте второго родителя и не обрезайте страницу с данными.",
    },
    ky: {
      description: "Ата-эненин экөөнүн тең паспортторунун көчүрмөсү жана маалыматтары — университеттин анкетасы үчүн.",
      where: [
        "Ар бир ата-эненин паспортундагы сүрөтү бар бетти тартыңыз",
        "Ар бири үчүн кураторго аты-жөнүн, телефонун, e-mail, ишин, кызматын жана дарегин жазыңыз",
        "Ата-энеңиздин бири иштебесе, ошондой деп жазыңыз",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · эки паспорт, жакшысы бир PDF",
      mistakes: "Экинчи ата-энени унутпаңыз жана маалымат бетин кеспеңиз.",
    },
  },
  {
    typeKey: "parental_consent",
    labels: [
      "нотариальное согласие родителей на выезд",
      "нотариальное согласие родителей на выезд, если вам нет 18 лет",
      "ата-эненин чыгууга нотариалдык макулдугу",
    ],
    keys: ["parental_consent"],
    sampleSrc: `${SAMPLE}/parental-consent.svg`,
    pins: [
      { n: 1, x: 50, y: 17, legend: { ru: "Согласие на выезд", ky: "Чыгууга макулдук" } },
      { n: 2, x: 30, y: 66, legend: { ru: "Подписи обоих родителей", ky: "Ата-эненин колдору" } },
      { n: 3, x: 75, y: 73, legend: { ru: "Печать нотариуса", ky: "Нотариустун мөөрү" } },
    ],
    ru: {
      description: "Нотариальное согласие обоих родителей на выезд на учёбу за границу, если вам ещё нет 18 лет.",
      where: [
        "Родители вместе идут к нотариусу с паспортами",
        "Нотариус оформляет согласие на выезд на учёбу",
        "Загрузите согласие целиком, со всеми подписями и печатью",
      ],
      requirements: "PDF, JPG или PNG · до 25 МБ · все страницы",
      mistakes: "Нужны подписи обоих родителей: согласие одного не подойдёт.",
    },
    ky: {
      description: "18 жашка толо элек болсоңуз, ата-эненин экөөнүн тең чет өлкөгө окууга чыгууга нотариалдык макулдугу.",
      where: [
        "Ата-энеңиз паспорттору менен нотариуска чогуу барышат",
        "Нотариус окууга чыгууга макулдук түзөт",
        "Макулдукту бардык колдору жана мөөрү менен толугу менен жүктөңүз",
      ],
      requirements: "PDF, JPG же PNG · 25 МБга чейин · бардык барактар",
      mistakes: "Ата-эненин экөөнүн тең колу керек: бирөөнүн гана макулдугу жарабайт.",
    },
  },
];

/** Нижний регистр, «ё» → «е», лишние пробелы сняты. KY- и RU-подписи сравниваются одинаково. */
export function normalizeDocumentLabel(label: string): string {
  return label
    .trim()
    .toLocaleLowerCase("ru")
    .replaceAll("ё", "е")
    .replace(/[«»"“”]/gu, "")
    .replace(/\s+/gu, " ")
    .replace(/[.,;:!?]+$/u, "");
}

const KEY_INDEX = new Map<string, DocumentGuide>();
const LABEL_INDEX = new Map<string, DocumentGuide>();
for (const guide of GUIDES) {
  for (const key of guide.keys) KEY_INDEX.set(key, guide);
  for (const label of guide.labels) LABEL_INDEX.set(normalizeDocumentLabel(label), guide);
}

/*
 * Подпись, которую куратор написал сам, узнаётся по слову — но только если это документ самого ученика, а не похожий:
 * паспорт родителя, перевод или апостиль аттестата, медицинская страховка, договор аренды, анкета на визу, диплом
 * олимпиады. Чужая справка хуже, чем никакой: с такими словами кнопки «!» нет. Точные подписи из списка (LABEL_INDEX)
 * эта проверка не трогает.
 */
const NOT_THIS_DOCUMENT = /родител|отц|отец|матер|мать|ата-эне|ата эне|parent|father|mother|перевод|котормо|translation|апостил|нотариал|apostille|страхов|insurance|аренд|олимпиад|виз[аыуе]|визов|visa/u;

const LABEL_RULES: readonly Readonly<{ typeKey: DocumentGuideType; test: (label: string) => boolean }>[] = [
  { typeKey: "csca_result", test: (label) => /csca/u.test(label) },
  { typeKey: "language_certificate", test: (label) => /toefl|ielts|hsk|duolingo|\bpte\b|сертификат по языку|сертификат о знании языка|тил боюнча сертификат|языковой сертификат/u.test(label) },
  { typeKey: "motivation_letter", test: (label) => /мотивационн|мотивациялык/u.test(label) },
  { typeKey: "recommendation_letter", test: (label) => /рекомендательн|рекомендациялык/u.test(label) },
  { typeKey: "payment_receipt", test: (label) => /чек об оплате|квитанц|төлөм чеги|^чек$/u.test(label) },
  { typeKey: "application_form", test: (label) => /анкета|заявление|^арыз$|application form/u.test(label) },
  // Справка — о договоре с EVO: «Договор с вузом» или «договор аренды» — другие бумаги.
  { typeKey: "contract", test: (label) => /^(договор|келишим|contract)( с evo| evo)?$/u.test(label) },
  { typeKey: "police_certificate", test: (label) => /несудимост|соттолбогон/u.test(label) },
  { typeKey: "medical", test: (label) => /медицинск|медициналык/u.test(label) },
  // «Выписка» бывает и из аттестата, и оценок: банковская — только со словом «банк» или «счёт».
  { typeKey: "bank_statement", test: (label) => /справка из банка|банктан маалымкат|bank statement|выписка (из|с|по) (банк|сче|сч)|банковск(ая|ой) выписк/u.test(label) },
  { typeKey: "study_certificate", test: (label) => /справка с места учебы|окуу жайынан маалымкат/u.test(label) },
  { typeKey: "birth_certificate", test: (label) => /свидетельств[оа] о рождении|туулгандыгы тууралуу/u.test(label) },
  { typeKey: "attestat", test: (label) => /аттестат|диплом|транскрипт|transcript|diploma|табел|ведомость оценок/u.test(label) },
  // «Фото паспорта», «фото с паспортом» — это скан паспорта, а не фото 3×4 («Фото на паспорт» — фото 3×4).
  { typeKey: "photo", test: (label) => /^(фото|фотография|photo|сүрөт|цветное фото)( |$)/u.test(label) && !/паспорта|с паспортом|и паспорт|of passport|passport (page|copy|scan)/u.test(label) },
  { typeKey: "passport", test: (label) => /загранпаспорт|паспорт|passport|чет өлкө/u.test(label) && !/фото/u.test(label) },
];

const GUIDE_BY_TYPE = new Map(GUIDES.map((guide) => [guide.typeKey, guide]));

export type DocumentGuidePinView = Readonly<{ n: 1 | 2 | 3; x: number; y: number; legend: string }>;

export type DocumentGuideSampleSetView = Readonly<{
  id: string;
  label: string;
  /** `thumb` — та же страница шириной 240 px для полосы миниатюр. */
  pages: readonly Readonly<{ src: string; thumb: string; caption: string }>[];
  download: Readonly<{ href: string; label: string }> | null;
}>;

export type DocumentGuideView = Readonly<{
  typeKey: DocumentGuideType;
  description: string;
  where: readonly string[];
  requirements: string;
  mistakes: string;
  /** Нарисованная схема с метками: показывается, когда настоящих образцов для страны нет (и в приложении). */
  sampleSrc: string;
  pins: readonly DocumentGuidePinView[];
  /** Настоящие образцы с закрытыми личными данными (document-sample-sets.ts). Пусто — показывается схема. */
  sampleSets: readonly DocumentGuideSampleSetView[];
  /** Когда нужен документ для страны поступления («Ноябрь–декабрь»). */
  when: string | null;
  /** Требования страны поступления (пока только Китай). Нет страны или заметок — null. */
  countryNotes: Readonly<{
    country: GuideCountry;
    items: readonly string[];
    sections: readonly Readonly<{ title: string; items: readonly string[] }>[];
  }> | null;
  /** «Как сфотографировать» — у бумажных документов; не у фото, договора EVO и отчётов тестов (их скачивают). */
  photoTips: boolean;
  /** Памятка «каким должно быть фото» — только у документа «Фото»; страна задаёт размер. */
  photoRules: Readonly<{ country: GuideCountry | null }> | null;
}>;

export type GuideCountry = "CN" | "MY" | "CZ";

/** Без «Как сфотографировать»: само фото, договор EVO (скачивают) и отчёты тестов (скачивают PDF из кабинета теста). */
const NO_PHOTO_TIPS: ReadonlySet<DocumentGuideType> = new Set(["photo", "contract", "csca_result", "language_certificate"]);

const COUNTRY_GUIDES: Readonly<Record<GuideCountry, Readonly<Partial<Record<DocumentKindCode, CountryDocumentGuide>>>>> = {
  CN: CN_DOCUMENT_GUIDES,
  MY: {},
  CZ: {},
};

const GUIDE_COUNTRIES = Object.keys(COUNTRY_GUIDES) as readonly GuideCountry[];

function guideCountry(country: string | null | undefined): GuideCountry | null {
  const code = country?.trim().toUpperCase();
  return GUIDE_COUNTRIES.find((known) => known === code) ?? null;
}

/**
 * Языковые тесты, которые пункт может назвать сам. HSK — отдельный документ со своим примером (владелец 24.11.2026):
 * «Сертификат IELTS» показывает только IELTS, «Сертификат HSK» — только HSK. Пункт без названия теста («Сертификат о
 * знании языка») показывает примеры страны дела. У TOEFL своего примера нет — у такого пункта общая схема.
 */
const NAMED_LANGUAGE_TESTS: readonly Readonly<{ id: string; pattern: RegExp }>[] = [
  { id: "ielts", pattern: /ielts/u },
  { id: "hsk", pattern: /hsk/u },
  { id: "toefl", pattern: /toefl/u },
];

function namedLanguageTests(guide: DocumentGuide, label: string): readonly string[] {
  if (guide.typeKey !== "language_certificate") return [];
  const normalized = normalizeDocumentLabel(label);
  return NAMED_LANGUAGE_TESTS.filter((test) => test.pattern.test(normalized)).map((test) => test.id);
}

function viewOf(guide: DocumentGuide, locale: Locale, country: GuideCountry | null, label = ""): DocumentGuideView {
  const ky = locale === "ky";
  const copy = ky ? guide.ky : guide.ru;
  const local = country ? COUNTRY_GUIDES[country][guide.typeKey] : undefined;
  const pick = <T,>(line: Readonly<{ ru: T; ky: T }>): T => (ky ? line.ky : line.ru);
  const notes = local?.notes ? pick(local.notes) : [];
  const sections = (local?.sections ?? []).map((section) => ({ title: pick(section.title), items: pick(section.items) }));
  const named = namedLanguageTests(guide, label);
  const sampleSets = (DOCUMENT_SAMPLE_SETS[guide.typeKey] ?? [])
    .filter((set) => (named.length > 0 ? named.includes(set.id)
      : (!set.country || set.country === country) && !(country && set.exceptCountries?.includes(country))))
    .map((set) => ({
      id: set.id,
      label: pick(set.label),
      pages: set.pages.map((item) => ({
        src: `${SAMPLE}/${item.file}`,
        thumb: `${SAMPLE}/${item.file.replace(/\.jpg$/u, "-t.jpg")}`,
        caption: pick(item.caption),
      })),
      download: set.download ? { href: `${SAMPLE}/${set.download.file}`, label: pick(set.download.label) } : null,
    }));
  return {
    typeKey: guide.typeKey,
    description: local?.lead ? pick(local.lead) : copy.description,
    where: local?.where ? pick(local.where) : copy.where,
    requirements: copy.requirements,
    mistakes: copy.mistakes,
    sampleSrc: guide.sampleSrc,
    pins: guide.pins.map((pin) => ({
      n: pin.n,
      x: pin.x,
      y: pin.y,
      legend: ky ? pin.legend.ky : pin.legend.ru,
    })),
    sampleSets,
    when: local?.when ? pick(local.when) : null,
    countryNotes: country && (notes.length || sections.length) ? { country, items: notes, sections } : null,
    photoTips: !NO_PHOTO_TIPS.has(guide.typeKey),
    photoRules: guide.typeKey === "photo" ? { country } : null,
  };
}

/**
 * Страна справки для документа (373): страна его дела — то же правило, по которому поставлен список; если она неизвестна
 * (чтение не удалось или дело без страны) — запасная страна, выбор студента. У студента с делами в двух странах каждая
 * строка берёт страну своего дела.
 *
 * Дела Европы база отдаёт одним направлением «EUROPE», без страны: её называет выбор студента (он же берётся из анкеты и
 * дела), но только страна Европы. Выбрал в портале Китай, а дело в Европе — справка общая, а не китайская.
 */
export function documentGuideCountry(
  caseId: string,
  caseCountries: ReadonlyMap<string, string>,
  fallback: string | null,
): string | null {
  const place = caseCountries.get(caseId);
  if (place === undefined) return fallback;
  if (studyCountryDirection(place) !== null || fallback === null) return place;
  return studyCountryDirection(fallback) === place ? fallback : place;
}

/**
 * Справка к пункту списка. Нет совпадения — null: кнопку «!» не рисуют.
 * Известный ключ важнее подписи. Неизвестный ключ не мешает узнать документ по имени.
 */
export function documentGuideView(
  input: Readonly<{ requirementKey: string | null; label: string }>,
  locale: Locale,
  /** Страна поступления (`CN`, `MY`, …): добавляет её требования. Без страны — общая справка. */
  country: string | null = null,
): DocumentGuideView | null {
  const place = guideCountry(country);
  const byKey = input.requirementKey ? KEY_INDEX.get(input.requirementKey) : undefined;
  if (byKey) return viewOf(byKey, locale, place, input.label);
  const normalized = normalizeDocumentLabel(input.label);
  if (!normalized) return null;
  const byLabel = LABEL_INDEX.get(normalized);
  if (byLabel) return viewOf(byLabel, locale, place, input.label);
  if (NOT_THIS_DOCUMENT.test(normalized)) return null;
  const rule = LABEL_RULES.find((candidate) => candidate.test(normalized));
  if (!rule) return null;
  const guide = GUIDE_BY_TYPE.get(rule.typeKey);
  return guide ? viewOf(guide, locale, place, input.label) : null;
}

/** Все образцы каталога. Тесты сверяют, что файл есть и это вымышленный образец. */
export function documentGuideSamples(): readonly Readonly<{ typeKey: DocumentGuideType; sampleSrc: string }>[] {
  return GUIDES.map((guide) => ({ typeKey: guide.typeKey, sampleSrc: guide.sampleSrc }));
}
