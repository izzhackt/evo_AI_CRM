import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { viteSingleFile } from "vite-plugin-singlefile"

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === "single" ? [viteSingleFile()] : [])],
  base: "./",
  resolve: { alias: { "@": resolve(import.meta.dirname, "./src") } },
  build: mode === "single" ? { outDir: "export-site", assetsInlineLimit: 100_000_000 } : { outDir: "export-site-multi" },
}))
