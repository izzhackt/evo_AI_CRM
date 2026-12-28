import { UNIVERSITY_PHOTOS } from "@web/lib/platform-university-catalog";

import manifest from "@/features/universities/photo-manifest.generated.json";
import { geographyPhotoUrls, photoWidthStep, universityPhotoCaption, universityPhotoCredit, universityPhotoUrls } from "@/features/universities/photos";

const BASE = "http://localhost:46421/";

/** Ключ с фото в библиотеке, но без копии в бакете. Берётся из данных, а не зашит: тест не ломается, когда очередное фото переносят в бакет. */
function keyWithoutCopy(): string {
  const key = Object.keys(UNIVERSITY_PHOTOS).find((candidate) => !Object.hasOwn(manifest.entries, candidate));
  if (key === undefined) throw new Error("в библиотеке нет фото без копии в бакете: этому тесту нужен такой ключ");
  return key;
}

/** Имя файла берётся из манифеста: при замене снимка оно меняется, а правило адреса нет. */
const SUNWAY = manifest.entries.sunway;

describe("адреса фото (бакет portal-university-photos)", () => {
  it("вуз: только копия из манифеста, ключ без копии или неизвестный - заглушка", () => {
    const urls = universityPhotoUrls("sunway", BASE, 700);
    expect(urls?.original).toBe(`http://localhost:46421/storage/v1/object/public/portal-university-photos/${SUNWAY}`);
    expect(urls?.sized).toBe(`http://localhost:46421/storage/v1/render/image/public/portal-university-photos/${SUNWAY}?width=800&height=2500&resize=contain&quality=70`);
    // фото есть в библиотеке, но не перенесено в бакет: hotlink запрещён
    expect(universityPhotoUrls(keyWithoutCopy(), BASE)).toBeNull();
    expect(universityPhotoUrls("нет-такого", BASE)).toBeNull();
    expect(universityPhotoUrls(null, BASE)).toBeNull();
  });

  it("страна и город: только путь geography/... с 12 знаками sha256", () => {
    const ok = geographyPhotoUrls({ path: "geography/cities/penang-0123456789ab.jpg" }, "https://x.supabase.example", 1000);
    expect(ok?.original).toBe("https://x.supabase.example/storage/v1/object/public/portal-university-photos/geography/cities/penang-0123456789ab.jpg");
    expect(ok?.sized).toContain("?width=1080&height=2500&resize=contain&quality=70");
    expect(geographyPhotoUrls({ path: "geography/cities/../x.jpg" }, BASE)).toBeNull();
    expect(geographyPhotoUrls({ path: "other/penang-0123456789ab.jpg" }, BASE)).toBeNull();
    expect(geographyPhotoUrls(null, BASE)).toBeNull();
  });

  it("шаг ширины: ближайший не меньше нужного, не больше 2048", () => {
    expect(photoWidthStep(100)).toBe(320);
    expect(photoWidthStep(1081)).toBe(1280);
    expect(photoWidthStep(5000)).toBe(2048);
  });

  // Модель: автор и лицензия остаются в данных, хотя на экране их нет (решение владельца 07.12.2026).
  it("автор и лицензия фото вуза есть в модели; неизвестный ключ - нет записи", () => {
    const free = Object.entries(UNIVERSITY_PHOTOS).find(([, photo]) => photo.license === "CC BY-SA 4.0")?.[0] ?? null;
    expect(universityPhotoCredit(free)).toMatchObject({ kind: "author", license: "CC BY-SA 4.0" });
    expect(universityPhotoCredit("sunway")).toMatchObject({ kind: "official" });
    expect(universityPhotoCredit("нет")).toBeNull();
  });

  it("описание фото (подпись для читалки): из библиотеки, неизвестный ключ и null - нет описания", () => {
    expect(universityPhotoCaption("sunway")).toBe(UNIVERSITY_PHOTOS.sunway.caption);
    expect(universityPhotoCaption("нет-такого")).toBeNull();
    expect(universityPhotoCaption(null)).toBeNull();
  });
});
