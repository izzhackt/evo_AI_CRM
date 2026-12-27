// Entry of the funnel broadcast pass (migration 483, ADR 0039; docs/design/v3/product.md «27.12 — Рассылка из воронки продаж»).
// Bundled by scripts/maintenance/build-funnel-broadcast.mjs into .next/funnel-broadcast.mjs and run once a minute by the
// systemd timer on the host (deploy/whatsapp-broadcast/) as `docker exec evo-crm-app-1 node /app/funnel-broadcast.mjs`.
// One pass asks the database what is due (`platform.funnel_broadcast_tick_v1`, service only: the switch, the pause between
// messages, the hours and the daily limit are decided there) and sends at most ONE message through the ordinary manual-send
// path; a send is never retried. The only output is one JSON line of fixed words: no phone number, message text, client id
// or key.
import { runFunnelBroadcastPass } from "../../src/lib/server/funnel-broadcast-worker.ts";

// Hard stop: the unit's TimeoutStartSec is 120 s and `docker exec` leaves the process running when systemd gives up. A pass
// is a few database requests and at most one provider call (10 s timeout); this guards a hung socket. A send cut off in the
// middle stays claimed: once its lease runs out a later pass records it as «итог неизвестен», and it is never sent again.
const hardStop = setTimeout(() => {
  console.error("funnel_broadcast_timeout");
  process.exit(1);
}, 100_000);
hardStop.unref();

try {
  const report = await runFunnelBroadcastPass();
  console.log(JSON.stringify(report.log));
  process.exitCode = report.exitCode;
} catch {
  console.error("funnel_broadcast_failed");
  process.exitCode = 1;
}
