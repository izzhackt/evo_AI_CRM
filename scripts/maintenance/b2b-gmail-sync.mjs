// Entry of one Gmail sync pass for «Партнёры» (plan §6.2.3). Bundled by scripts/maintenance/build-b2b-gmail-sync.mjs into
// .next/b2b-gmail-sync.mjs and run by the systemd timer on the host (deploy/b2b-gmail/) as
// `docker exec evo-crm-app-1 node /app/b2b-gmail-sync.mjs`. Without the mailbox settings on the server, or until an
// administrator connects the mailbox in the CRM, a pass does nothing. The only output is one JSON line of fixed words and
// counts: no address, subject, letter text or token.
import { runB2bGmailSyncPass } from "../../src/lib/server/b2b-gmail-sync.ts";

// Hard stop: `docker exec` leaves the process running when systemd gives up (TimeoutStartSec 300 s). A cut pass keeps its
// lease for 10 minutes, then the next pass continues from the saved position.
const hardStop = setTimeout(() => {
  console.error("b2b_gmail_sync_timeout");
  process.exit(1);
}, 280_000);
hardStop.unref();

const pass = await runB2bGmailSyncPass();
console.log(JSON.stringify(pass.log));
process.exitCode = pass.exitCode;
