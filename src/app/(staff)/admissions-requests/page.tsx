import { redirect } from "next/navigation";

// Unified workflow (S1): «Заявки» moved from Admissions to Продажи — see
// /requests. This route stays connected (platform-route-contract.ts) only so
// old bookmarks/links still resolve; it performs no read or auth check of its
// own. The destination page enforces its own gate (the real admin only since
// 28.12.2026).
export default function AdmissionsRequestsRedirect() {
  redirect("/requests");
}
