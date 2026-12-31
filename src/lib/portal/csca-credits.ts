/**
 * Учебники, по которым частично составлены уроки и задания CSCA: веб `/portal/csca/licenses` и приложение. Данные
 * совпадают с `sources.json` предметов (тест portal-csca-subjects). Показываются только для открытых предметов.
 */
import type { CscaSubject } from "./csca.ts";

export const CSCA_CC_BY_URL = "https://creativecommons.org/licenses/by/4.0/";

export type CscaTextbook = Readonly<{ title: string; authors: string; publisher: string; licence: string; url: string }>;

export const CSCA_TEXTBOOKS: Readonly<Partial<Record<CscaSubject, CscaTextbook>>> = {
  physics: {
    title: "College Physics 2e",
    authors: "Paul Peter Urone, Roger Hinrichs, Kim Dirks, Kenneth Podolak, Manjula Sharma, Henry Smith",
    publisher: "OpenStax, Rice University",
    licence: "CC BY 4.0",
    url: "https://openstax.org/details/books/college-physics-2e",
  },
  chemistry: {
    title: "Chemistry 2e",
    authors: "Paul Flowers, Klaus Theopold, Richard Langley, William R. Robinson",
    publisher: "OpenStax, Rice University",
    licence: "CC BY 4.0",
    url: "https://openstax.org/details/books/chemistry-2e",
  },
};

export function cscaTextbooks(subjects: readonly CscaSubject[]): CscaTextbook[] {
  return subjects.flatMap((subject) => CSCA_TEXTBOOKS[subject] ?? []);
}
