import type { ViewAsProps } from "@/components/staff/view-as/ViewAsMenu";

import { readViewAsState, type ActivePlatformActor } from "../platform-auth";
import { startViewAsAction, stopViewAsAction } from "../view-as-actions";

/** «Смотреть как» под именем: только настоящему администратору, в том числе пока он смотрит чужими глазами. */
export async function readViewAsMenu(actor: ActivePlatformActor): Promise<ViewAsProps | undefined> {
  if (!actor.viewOnly && actor.systemRole !== "admin") return undefined;
  const view = await readViewAsState().catch(() => null);
  return view ? {
    people: view.people, viewing: actor.viewOnly ? actor.membershipId : null,
    pickAction: startViewAsAction, exitAction: stopViewAsAction,
  } : undefined;
}
