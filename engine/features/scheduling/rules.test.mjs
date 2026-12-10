import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { manualClock } from "./clock.mjs";
import feature, { schedulingOf } from "./feature.mjs";
import { firingText, firstFiring, keptUnattended, missedOccurrences, queueOccurrence } from "./rules.mjs";
import { FIELD, unattendedToolsTransform } from "./transforms.mjs";

const { RRule } = await importDsh("util/time/lib/index.js");
const rule = (text) => RRule.parse(text).rule;
const NOW = Date.parse("2026-12-11T09:00:00.000Z");
const MINUTE = 60_000;
const ONCE = (at) => rule(`DTSTART:${at}\nRRULE:FREQ=DAILY;COUNT=1`);
const EVERY_MINUTE = rule("DTSTART:20261211T090000Z\nRRULE:FREQ=MINUTELY");
const limits = { now: NOW, minSeconds: 10, horizonDays: 7 };

test("the scheduling feature is a sound declaration, and mounts its plugin with the tools option", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const out = feature.compile({ options: { unattendedTools: "read-only-web-mcp" } });
  assert.equal(out.root[0].config.unattendedTools, "read-only-web-mcp");
  assert.deepEqual(out.gateway, [unattendedToolsTransform]);
  assert.deepEqual(feature.compile({ options: { unattendedTools: "all" } }).gateway, []);
});

test("an agent's own agentWakeups wins over the harness's, and the other limits are the harness's", () => {
  const own = schedulingOf({ agentOptions: { lead: { scheduling: { agentWakeups: true } } } }, { id: "lead" }, { scheduling: { agentWakeups: false, maxWakeupsPerSession: 3 } });
  assert.equal(own.agentWakeups, true);
  assert.equal(own.maxWakeupsPerSession, 3);
});

test("a one-time task sooner than the minimum is raised to it, with Kilo Code's notice", () => {
  const first = firstFiring(ONCE("20261211T090005Z"), limits);
  assert.deepEqual(first, { at: NOW + 10_000, oneShot: true, endsAt: null, notice: "The requested time is under the 10-second minimum and was raised to it." });
});

test("a one-time task beyond the horizon is pulled back to it, and one within it keeps its time", () => {
  assert.equal(firstFiring(ONCE("20261230T090000Z"), limits).notice, "The requested time is beyond the 7-day horizon and was pulled back to it.");
  assert.equal(firstFiring(ONCE("20261230T090000Z"), limits).at, NOW + 7 * 86_400_000);
  assert.deepEqual(firstFiring(ONCE("20261211T100000Z"), limits), { at: Date.parse("2026-12-11T10:00:00Z"), oneShot: true, endsAt: null, notice: null });
  assert.equal(firstFiring(ONCE("20261230T090000Z"), { ...limits, horizonDays: null }).notice, null);
});

test("a recurring task ends at the horizon, and one too frequent or without a future occurrence is refused", () => {
  const every = firstFiring(EVERY_MINUTE, limits);
  assert.equal(every.oneShot, false);
  assert.equal(every.endsAt, NOW + 7 * 86_400_000);
  assert.equal(firstFiring(EVERY_MINUTE, { ...limits, minSeconds: 120 }).error.code, "frequency_too_high");
  assert.equal(firstFiring(ONCE("20200101T000000Z"), limits).error.code, "not_future");
});

test("after downtime a recurring task owes its latest, none, or all of the occurrences it missed", () => {
  const input = { from: NOW, now: NOW + 3.5 * MINUTE, endsAt: null };
  assert.deepEqual(missedOccurrences(EVERY_MINUTE, { ...input, policy: "latest" }), { due: [NOW + 3 * MINUTE], next: NOW + 4 * MINUTE });
  assert.deepEqual(missedOccurrences(EVERY_MINUTE, { ...input, policy: "skip" }), { due: [], next: NOW + 4 * MINUTE });
  assert.equal(missedOccurrences(EVERY_MINUTE, { ...input, policy: "all" }).due.length, 4);
  assert.deepEqual(missedOccurrences(EVERY_MINUTE, { ...input, policy: "all", endsAt: NOW + MINUTE }), { due: [NOW, NOW + MINUTE], next: null });
  assert.deepEqual(missedOccurrences(null, { ...input, policy: "skip" }), { due: [NOW], next: null }, "a one-time task fires once");
});

test("an occurrence that comes due while another waits is kept by the policy", () => {
  assert.deepEqual(queueOccurrence(["a"], "b", "latest"), ["b"]);
  assert.deepEqual(queueOccurrence(["a"], "b", "all"), ["a", "b"]);
  assert.deepEqual(queueOccurrence(["a"], "b", "skip"), ["a"]);
  assert.deepEqual(queueOccurrence([], "b", "skip"), ["b"]);
});

test("a firing's message is Kilo Code's wakeup or cron text, or the prompt alone without the notice", () => {
  const at = Date.parse("2026-12-11T09:10:00Z");
  assert.equal(firingText({ id: "s1", prompt: "Check the build.", oneShot: true }, at, true), "[scheduled wakeup] Check the build.\n\n(No user is present. You scheduled this wakeup yourself as s1, due 2026-12-11T09:10:00.000Z.)");
  assert.match(firingText({ id: "s1", prompt: "Report.", oneShot: false }, at, true), /^\[scheduled cron task\] Report\.\n\n\(No user is present\. You scheduled this recurring task yourself as s1/);
  assert.equal(firingText({ id: "s1", prompt: "Report.", oneShot: false }, at, false), "Report.");
});

test("a scheduled run keeps web and MCP tools, and the transform narrows only marked requests", () => {
  assert.equal(keptUnattended("web_search"), true);
  assert.equal(keptUnattended("mcp__github__issues"), true);
  assert.equal(keptUnattended("bash"), false);
  const body = { tools: [{ function: { name: "bash" } }, { function: { name: "web_fetch" } }] };
  assert.equal(unattendedToolsTransform.applies({ fields: { [FIELD]: true } }), true);
  assert.equal(unattendedToolsTransform.applies({ fields: {} }), false);
  unattendedToolsTransform.request(body);
  assert.deepEqual(body.tools.map((tool) => tool.function.name), ["web_fetch"]);
  const none = { tools: [{ function: { name: "bash" } }], tool_choice: "auto" };
  unattendedToolsTransform.request(none);
  assert.deepEqual(none, {});
});

test("the manual clock fires its timers in time order as it is moved", () => {
  const clock = manualClock(0);
  const fired = [];
  clock.setTimeout(() => fired.push("b"), 20);
  const cancelled = clock.setTimeout(() => fired.push("x"), 5);
  clock.setTimeout(() => {
    fired.push("a");
    clock.setTimeout(() => fired.push("c"), 15);
  }, 10);
  clock.clearTimeout(cancelled);
  clock.advance(19);
  assert.deepEqual(fired, ["a"]);
  clock.advance(10);
  assert.deepEqual(fired, ["a", "b", "c"]);
  assert.equal(clock.now(), 29);
  assert.equal(clock.pending(), 0);
});
