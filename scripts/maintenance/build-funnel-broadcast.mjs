import { build } from "esbuild";

// One self-contained file for the image: `node /app/funnel-broadcast.mjs`.
// `react-server` resolves the `server-only` guard to its empty module, as for the other maintenance jobs.
await build({
  entryPoints: ["scripts/maintenance/funnel-broadcast.mjs"],
  outfile: ".next/funnel-broadcast.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  conditions: ["react-server"],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
