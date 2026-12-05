import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { chromium } from "playwright-core"

const file = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "export-site/index.html")).href
const only = process.argv[2]
const jobs = [
  ["01-menu-ucheba-chinese", "s=menu"],
  ["02-home-first-view", "s=home"],
  ["03-home-full", "s=home&tall=1"],
  ["04-home-registered", "s=home&reg=1"],
  ["05-home-loading-skeleton", "s=home-loading"],
  ["06-live-room", "s=live&tall=1"],
  ["07-live-zoom-fallback", "s=live-zoom&tall=1"],
  ["08-recording-notes", "s=rec&tall=1"],
  ["09-recording-vocab", "s=rec&tab=vocab&tall=1"],
  ["10-flashcards", "s=cards&tall=1"],
  ["11-quiz-wrong-feedback", "s=quiz&answer=wrong"],
  ["12-quiz-right-feedback", "s=quiz&answer=right"],
  ["13-quiz-result", "s=quiz-result&tall=1"],
  ["14-after-lesson-sheet", "s=after"],
  ["15-after-lesson-sent", "s=after&sent=1"],
  ["16-guest-signup", "s=guest&tall=1"],
  ["17-guest-signup-validation", "s=guest&invalid=1"],
  ["18-guest-confirmed", "s=guest-ok&tall=1"],
  ["19-funnel-for-team", "s=funnel&tall=1"],
]
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] })
const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "no-preference" })
for (const [n, qs] of jobs) {
  if (only && !n.includes(only)) continue
  await p.goto(`${file}?shot=1&${qs}`)
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(qs.includes("after") || qs.includes("menu") ? 900 : 700)
  if (n === "17-guest-signup-validation") await p.evaluate(() => document.getElementById("g-phone")?.scrollIntoView({ block: "center" }))
  await p.waitForTimeout(100)
  await p.screenshot({ path: `screens/${n}.png`, fullPage: qs.includes("tall=1") })
  console.log(n)
}
if (!only || only === "desk") {
  const d = await b.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1.5 })
  await d.goto(`${file}?shot=1&view=desktop&s=home`); await d.waitForTimeout(900)
  await d.screenshot({ path: "screens/20-desktop-home.png", fullPage: true })
  const s = await b.newPage({ viewport: { width: 1280, height: 920 }, deviceScaleFactor: 1.5 })
  await s.goto(`${file}?s=home`); await s.waitForTimeout(900)
  await s.screenshot({ path: "screens/00-prototype-overview.png" })
  console.log("desk")
}
await b.close()
