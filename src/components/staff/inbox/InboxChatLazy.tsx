"use client";

import dynamic from "next/dynamic";

import { onScreenLoadFailed } from "@/components/kit/LoadFailed";

/** Движок чата для карточки лида: его код подгружается, только когда лента с перепиской рисуется. */
export const InboxChatLazy = dynamic(() => import("./InboxChat").then((module) => module.InboxChat).catch(onScreenLoadFailed));
