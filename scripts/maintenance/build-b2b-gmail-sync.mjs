import { build } from "esbuild";

// One self-contained file for the image: `node /app/b2b-gmail-sync.mjs`.
// `react-server` resolves the `server-only` guard to its empty module, as for the other maintenance jobs.
await build({
  entryPoints: ["scripts/maintenance/b2b-gmail-sync.mjs"],
  outfile: ".next/b2b-gmail-sync.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  conditions: ["react-server"],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
