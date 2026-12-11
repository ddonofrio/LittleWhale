import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import { createClock } from "./clock.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { clockMessageDue, clockMessageText, dateLine, dateString, envBlock, envDateLine, formatDuration, formatTimestamp, intoEnvBlock, isoDate, resolveTimeZone, stripDateLines } from "./rules.mjs";

const NOON = Date.parse("2026-12-10T12:00:00Z");

test("the date-time feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile mounts the plugin for an agent whose date has a place, with the interval in milliseconds", () => {
  const out = feature.compile({ options: { clockRefreshMinutes: 10, timeZone: "UTC" }, optionsFor: (agent) => ({ datePlacement: agent.id === "a" ? "clock-messages" : "off" }) });
  assert.deepEqual(out.preset({ id: "a" }), [{ id: "littlewhale-date-time", name: PLUGIN, config: { placement: "clock-messages", refreshMs: 600000, timeZone: "UTC" } }]);
  assert.deepEqual(out.preset({ id: "b" }), []);
});

test("compile refuses a time zone that is not one, naming it", () => {
  assert.throws(() => feature.compile({ options: { clockRefreshMinutes: 10, timeZone: "Mars/Olympus" }, optionsFor: () => ({}) }), /"Mars\/Olympus" is not an IANA time zone/);
  assert.equal(resolveTimeZone("UTC"), "UTC");
});

test("the date line is Unsloth Studio's, in the time zone", () => {
  assert.equal(dateLine(NOON, "UTC"), "The current date is 2026-12-10.");
  assert.equal(dateLine(NOON, "Pacific/Kiritimati"), "The current date is 2026-12-11.");
  assert.equal(isoDate(NOON, "America/Los_Angeles"), "2026-12-10");
});

test("date lines are stripped from a text, and a text without one is left as it is", () => {
  assert.equal(stripDateLines("The current date is 2020-01-01.\nBe brief."), "Be brief.");
  assert.equal(stripDateLines("Be brief.\r\nThe current date is 2020-01-01.\r\n"), "Be brief.");
  assert.equal(stripDateLines("  Keep The current date is 2020-01-01. inline"), "  Keep The current date is 2020-01-01. inline");
});

test("Kilo Code's date line is toDateString's, and joins an <env> block before its end", () => {
  assert.equal(dateString(Date.parse("2026-12-01T12:00:00Z"), "UTC"), "Tue Dec 01 2026");
  assert.equal(envDateLine(NOON, "UTC"), "  Today's date: Thu Dec 10 2026");
  assert.equal(envBlock("  x"), "<env>\n  x\n</env>");
  assert.equal(intoEnvBlock("A\n<env>\n  Platform: linux\n</env>", "  Today's date: D"), "A\n<env>\n  Platform: linux\n  Today's date: D\n</env>");
  assert.equal(intoEnvBlock("No block.", "  x"), null);
});

test("a clock message is DeepSeek Harness's, with the elapsed time from the right baseline", () => {
  assert.equal(formatDuration(90_061_000), "1d 1h 1m 1s");
  assert.equal(formatDuration(5000), "5s");
  assert.equal(formatTimestamp(NOON, "UTC"), "2026-12-10T12:00:00+00:00[UTC]");
  assert.equal(
    clockMessageText({ now: NOON, turn: 2, step: 1, previous: NOON - 65_000, timeZone: "UTC" }),
    "Time sampled while preparing turn 2, step 1: 2026-12-10T12:00:00+00:00[UTC]\nBrowser time zone for this request: unavailable. Ask the user to clarify otherwise-unqualified dates and times.\nElapsed since the preceding model-visible message: 1m 5s.",
  );
  assert.match(clockMessageText({ now: NOON, turn: 1, step: 2, previous: undefined, timeZone: "UTC" }), /Elapsed since the preceding step context: unavailable\.$/);
});

test("a clock message is due with no interval, before the first, and once the interval has passed", () => {
  assert.ok(clockMessageDue({ now: 10, lastInjection: 9, refreshMs: 0 }));
  assert.ok(clockMessageDue({ now: 10, lastInjection: null, refreshMs: 600000 }));
  assert.ok(!clockMessageDue({ now: 120_000, lastInjection: 0, refreshMs: 600000 }));
  assert.ok(clockMessageDue({ now: 660_000, lastInjection: 0, refreshMs: 600000 }));
  assert.ok(clockMessageDue({ now: 0, lastInjection: 10, refreshMs: 600000 }), "a clock that went back sends one");
});

test("a clock reads the system clock, or the time in its file", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "lw-clock-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, "now");
  await writeFile(file, "2026-12-10T12:00:00Z\n");
  assert.equal(createClock(file).now(), NOON);
  await writeFile(file, "noon");
  assert.throws(() => createClock(file).now(), /does not hold an ISO 8601 time/);
  assert.ok(Math.abs(createClock().now() - Date.now()) < 1000);
});
