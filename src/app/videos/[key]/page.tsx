import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { TimelineVideoView } from "@/components/videos/TimelineVideoView";
import { todayForTimeline } from "@/lib/portal/country-timeline";
import { formatPortalString, getPortalStrings } from "@/lib/portal/i18n";
import { readPublishedTimelineVideo } from "@/lib/server/timeline-video-public-source";
import { timelineVideoContext } from "@/lib/timeline-video-context";
import { isTimelineVideoKey } from "@/lib/timeline-video-links";
import { timelineVideoLang } from "@/lib/timeline-video-player";

/**
 * Обучающий ролик шага пути (миграция 390, решение владельца Р1 03.12.2026): публичная страница без входа и без личных
 * данных, вне групп (staff)/(portal). Прокси пропускает ровно `/videos/<ключ>` GET/HEAD без сессии
 * (`isPublicTimelineVideoPage`). Ключ - строгий шаблон, иначе 404; не опубликован - спокойное «пока не загружено».
 */
export const dynamic = "force-dynamic";

type Props = Readonly<{
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>;

async function resolve({ params, searchParams }: Props) {
  const [{ key }, query] = await Promise.all([params, searchParams]);
  if (!isTimelineVideoKey(key)) notFound();
  const lang = timelineVideoLang(query.lang);
  const fromPortal = query.from === "portal";
  return { key, lang, fromPortal, strings: getPortalStrings("video", lang), read: await readPublishedTimelineVideo(key) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { lang, strings, read } = await resolve(props);
  const title = read.status === "ok" ? (lang === "ky" ? read.video.titleKy : read.video.titleRu) : strings.pageTitle;
  return { title: { absolute: `${title} | EVO Admissions` }, robots: { index: false, follow: false } };
}

export default async function TimelineVideoPage(props: Props) {
  const { key, lang, fromPortal, strings, read } = await resolve(props);
  // Где ролик стоит в пути - из JSON пути, не из базы: карточка шага видна и пока ролика нет.
  const context = timelineVideoContext(key, lang, todayForTimeline());
  const view = {
    lang,
    context,
    strings: {
      // «К моему пути» - только пришедшим из веб-кабинета (`from=portal`); из приложения назад - кнопкой браузера.
      backToPath: fromPortal ? strings.backToPath : null,
      play: strings.play,
      stepOf: context ? formatPortalString(strings.stepOf, { step: String(context.step), total: String(context.total) }) : "",
    },
  };
  if (read.status === "ok") {
    const title = lang === "ky" ? read.video.titleKy : read.video.titleRu;
    const credit = read.video.credit ? formatPortalString(strings.credit, { credit: read.video.credit }) : null;
    return <TimelineVideoView {...view} title={title} hint={null} credit={credit} playback={read.playback} />;
  }
  const missing = read.status === "missing";
  return (
    <TimelineVideoView
      {...view}
      title={missing ? strings.missingTitle : strings.unavailableTitle}
      hint={missing ? strings.missingHint : strings.unavailableHint}
      credit={null}
      playback={null}
    />
  );
}
