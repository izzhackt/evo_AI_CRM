// «Потянуть вниз» на оглавлениях «Учёба» и «Ещё»: перечитываются все чтения кабинета, что сейчас на экране (как у «Профиля» и
// «Главной»), спиннер держится до ответа последнего.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { usePortalApi } from "@/api/PortalApi";

export function usePortalRefresh(): Readonly<{ refreshing: boolean; refresh: () => void }> {
  const { userKey } = usePortalApi();
  const client = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(() => {
    setRefreshing(true);
    void client
      .refetchQueries({ queryKey: ["portal", userKey], type: "active" })
      .catch(() => undefined)
      .finally(() => setRefreshing(false));
  }, [client, userKey]);
  return { refreshing, refresh };
}
