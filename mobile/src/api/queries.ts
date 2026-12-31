// Чтения «Главной» и «Поступления» как запросы: у каждого источника своё состояние,
// сбой одного не роняет остальные (как в вебе, где каждый источник падает в свой
// fallback). Кэш держит последний удачный ответ, поэтому при потере связи экран
// показывает прежние данные, а не пустоту.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCallback, useRef } from "react";
import type { StudentCountryChoice } from "@web/lib/portal/country-choice";
import type { CscaSubject } from "@web/lib/portal/csca";

import { usePortalApi } from "@/api/PortalApi";
import {
  countryChoiceWrite,
  readCaseDirections,
  readCaseFiles,
  readCountryChoice,
  readDocuments,
  readPaymentCenter,
  readPayments,
  readCscaHome,
  readCscaSubjects,
  readFavorites,
  readHomeApplication,
  readNotifications,
  readOverview,
  readPreparations,
  readTimelineVideoKeys,
  saveCountryChoice,
} from "@/api/portal-reads";
import { HOME_FAVORITES_LIMIT } from "@/domain/home-model";
import { useFocusEffect } from "@/lib/focus";
import { RpcError, type FrozenWrite } from "@/lib/rpc";

const key = (userKey: string, name: string, ...rest: unknown[]) => ["portal", userKey, name, ...rest] as const;

/** Обзор дела и начисления: только assisted. */
export function useOverview() {
  const { transport, tier, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "overview"), queryFn: () => readOverview(transport), enabled: tier === "assisted" });
}

export function useNotifications() {
  const { transport, tier, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "notifications"), queryFn: () => readNotifications(transport), enabled: tier === "assisted" });
}

export function useDocuments() {
  const { transport, tier, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "documents"), queryFn: () => readDocuments(transport), enabled: tier === "assisted" });
}

export function useCaseFiles() {
  const { transport, tier, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "case-files"), queryFn: () => readCaseFiles(transport), enabled: tier === "assisted" });
}

/**
 * Страна своих дел (373) для справки «Пример». Страна дела меняется редко, поэтому по времени ответ не «стареет» и не
 * выгружается из кэша: пока открыт кабинет, лист открывается сразу, без запроса. Перечитывается, когда кабинет сам
 * обновляет чтения: вытягивание экрана и опрос оболочки (`PortalPoll` обновляет все открытые чтения, когда видит
 * изменение). Ключ с `userKey`: чужой кэш другому студенту не достаётся. Сбой на экран не выходит: справка берёт
 * выбор студента, а без него общую; сбой перечитывания оставляет прежнюю страну.
 */
export function useCaseDirections() {
  const { transport, tier, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "case-directions"), queryFn: () => readCaseDirections(transport), enabled: tier === "assisted", staleTime: Infinity, gcTime: Infinity });
}

export function usePayments() {
  const { transport, tier, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "payments"), queryFn: () => readPayments(transport), enabled: tier === "assisted" });
}

/** Экран «Оплата»: реквизиты, платежи, история чеков (миграция 358). */
export function usePaymentCenter() {
  const { transport, tier, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "payment-center"), queryFn: () => readPaymentCenter(transport), enabled: tier === "assisted" });
}

/** После отправки чека: экран «Оплата» читается заново (чек появляется «На проверке»). */
export function useInvalidatePaymentCenter() {
  const { userKey } = usePortalApi();
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: key(userKey, "payment-center") });
  }, [client, userKey]);
}

/** После загрузки файла: чек-лист и «Что сделать сейчас» читаются заново. */
export function useInvalidateAfterUpload() {
  const { userKey } = usePortalApi();
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: key(userKey, "documents") });
    void client.invalidateQueries({ queryKey: key(userKey, "overview") });
    void client.invalidateQueries({ queryKey: key(userKey, "notifications") });
  }, [client, userKey]);
}

export function useCountryChoice() {
  const { transport, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "country-choice"), queryFn: () => readCountryChoice(transport) });
}

/** Ключи опубликованных роликов пути: пока ответа нет или он с ошибкой, видео-ссылок в пути нет. */
export function useTimelineVideos() {
  const { transport, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "timeline-videos"), queryFn: () => readTimelineVideoKeys(transport) });
}

/**
 * Избранное «Главной»: общее число и первые карточки, сколько она показывает (веб `HOME_FAVORITES_LIMIT`: карточки, даты и
 * счёт во вкладке). Полный список со сравнением читается отдельно, пока открыт (`useAllFavorites`).
 */
export function useFavorites() {
  const { transport, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "favorites"), queryFn: () => readFavorites(transport, HOME_FAVORITES_LIMIT) });
}

/**
 * На возврат на вкладку устаревшие чтения кабинета обновляются (кэш показывается сразу).
 * Идущие запросы не перезапускаются; свежие (моложе staleTime) не трогаются.
 */
export function useRefetchOnFocus() {
  const { userKey } = usePortalApi();
  const client = useQueryClient();
  useFocusEffect(
    useCallback(() => {
      void client.refetchQueries({ queryKey: ["portal", userKey], type: "active", stale: true }, { cancelRefetch: false });
    }, [client, userKey]),
  );
}

/** Своя анкета до договора: даты отметок карточки «Ваша анкета» на «Главной» (только approved). */
export function useHomeApplication() {
  const { transport, tier, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "home-application"), queryFn: () => readHomeApplication(transport), enabled: tier === "approved" });
}

/** Карточка CSCA: читается только для Китая (`enabled` решает вызывающий). Ключ математики прежний, у других предметов свой. */
export function useCscaHome(enabled: boolean, subject: CscaSubject = "math") {
  const { transport, userKey } = usePortalApi();
  const queryKey = subject === "math" ? key(userKey, "csca-home") : key(userKey, "csca-home", subject);
  return useQuery({ queryKey, queryFn: () => readCscaHome(transport, subject), enabled });
}

/** Открытые предметы CSCA (learning_csca_tracks_v1). */
export function useCscaSubjects() {
  const { transport, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "csca-subjects"), queryFn: () => readCscaSubjects(transport) });
}

export function usePreparations() {
  const { transport, studentCaseId, userKey } = usePortalApi();
  return useQuery({ queryKey: key(userKey, "preparations"), queryFn: () => readPreparations(transport, studentCaseId) });
}

/**
 * Сохранение страны пути. Запись замораживается на выбор: повтор после сбоя шлёт
 * тот же запрос (тот же `p_request_id`); после успеха или смены страны замораживается
 * новая. Ответ сервера кладётся прямо в кэш выбора.
 */
export function useSaveCountryChoice() {
  const { transport, userKey } = usePortalApi();
  const client = useQueryClient();
  const frozen = useRef<{ country: string; write: FrozenWrite } | null>(null);
  return useMutation<StudentCountryChoice, Error, string>({
    mutationFn: (country) => {
      if (frozen.current?.country !== country) frozen.current = { country, write: countryChoiceWrite(country) };
      return saveCountryChoice(transport, frozen.current.write);
    },
    onSuccess: (choice) => {
      frozen.current = null;
      client.setQueryData(key(userKey, "country-choice"), choice);
    },
  });
}

export type SourceState = "loading" | "error" | "ready";

/** Состояние источника для экрана: данные из кэша важнее свежей ошибки. */
export function sourceState(query: { data: unknown; isPending: boolean; isError: boolean; fetchStatus: string; status: string }): SourceState {
  if (query.data !== undefined) return "ready";
  if (query.status === "error") return "error";
  return "loading";
}

/** Ключ строки ошибки загрузки: связь, сервер или общая. */
export function loadErrorKey(error: unknown): "error.offline" | "error.server" | "error.load" {
  if (error instanceof RpcError) {
    if (error.kind === "transport") return "error.offline";
    if (error.kind === "server") return "error.server";
  }
  return "error.load";
}
