// Итог сверки «Аналитика» с экранами: когда она падает. Саму сверку на базе гоняет задание «Migration boundary».
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { verdict } from "../scripts/checks/director-reconciliation.mjs";

const row = (known) => ({ id: "row", known });
const report = (theRow, entries) => entries.map(([period, director, screen]) => ({
  id: `row · ${period}`, row: theRow, period: { key: period }, numbers: [["число", director, screen]],
}));
const pinned = (periods) => ({ число: { why: "так задумано", periods } });

test("equal numbers pass, whatever the database sent them as", () => {
  assert.equal(verdict(report(row(), [["month", "5.00", 5]])).ok, true);
});

test("a difference that is not written down fails", () => {
  const result = verdict(report(row(), [["month", 2, 3]]));
  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /row · month/u);
});

test("the written difference passes only with exactly those numbers", () => {
  const known = pinned({ month: [{ USD: "1.00" }, { USD: "2.00" }] });
  assert.equal(verdict(report(row(known), [["month", { USD: "1.00" }, { USD: 2 }]])).ok, true);
  assert.equal(verdict(report(row(known), [["month", { USD: "1.00" }, { USD: "3.00" }]])).ok, false);
  assert.equal(verdict(report(row(known), [["month", { USD: "1.00", EUR: "1.00" }, { USD: "2.00" }]])).ok, false);
});

test("a written difference that disappeared fails", () => {
  assert.equal(verdict(report(row(pinned({ month: [1, 2] })), [["month", 2, 2]])).ok, false);
});

test("a difference written for one period does not excuse another", () => {
  const known = pinned({ month: [1, 2] });
  assert.equal(verdict(report(row(known), [["month", 1, 2], ["week", 1, 2]])).ok, false);
  assert.equal(verdict(report(row(known), [["month", 1, 2], ["week", 1, 1]])).ok, true);
});

test("a written difference for a period the check never computed fails", () => {
  assert.equal(verdict(report(row(pinned({ quarter: [1, 2] })), [["month", 1, 1]])).ok, false);
});

test("a number that is empty in every period proves nothing and fails", () => {
  assert.equal(verdict(report(row(), [["month", 0, 0], ["week", [], []]])).ok, false);
});

test("a run through a symlinked path still runs the check", () => {
  const dir = mkdtempSync(join(tmpdir(), "recon-link-"));
  const link = join(dir, "repo");
  symlinkSync(fileURLToPath(new URL("..", import.meta.url)), link, "dir");
  try {
    const run = spawnSync(process.execPath,
      ["--experimental-strip-types", join(link, "scripts/checks/director-reconciliation.mjs")], { encoding: "utf8" });
    // Без --container проверка обязана отказаться, а не выйти молча с кодом 0.
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /--container/u);
  } finally {
    unlinkSync(link);
    rmdirSync(dir);
  }
});
