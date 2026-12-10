// The date-time feature through the public API: the date line first in the system prompt, the date in the
// environment block, clock messages at most once per interval, and no date at all; a clock file stands in for the
// time so the tests do not depend on the day they run.
import assert from "node:assert/strict";
import { call, covers, harness, say, systemText, test } from "../../../testing/index.mjs";
import { userTexts } from "../../system-prompt-assembly/e2e/messages.mjs";
import dateTime from "../feature.mjs";
import { testClock, withClock } from "./clock.mjs";

const ID = "date-time";

/** The feature's options with some set. */
const options = (own = {}) => ({ [ID]: { datePlacement: "system-first-line", clockRefreshMinutes: 10, timeZone: "UTC", ...own } });

/** The feature reading a test clock. */
async function clocked(t, iso) {
  const clock = await testClock(t, iso);
  return { clock, feature: withClock(dateTime, clock.path) };
}

/** A clock message's text pattern. */
const CLOCK = /^Time sampled while preparing turn \d+, step \d+: /;

test("under system-first-line the system prompt opens with the date in the time zone, the agent's own value over the harness's", async (t) => {
  covers(t, "date-time.datePlacement:system-first-line", "date-time.datePlacement:per-agent", "date-time.timeZone:set", "date-time#first-line");
  const { feature } = await clocked(t, "2026-12-10T23:30:00Z");
  const h = await harness(t, { features: [feature], options: options({ datePlacement: "off", timeZone: "Europe/Madrid" }), agentOptions: { lead: { [ID]: { datePlacement: "system-first-line" } } }, script: [say("Hi.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), "The current date is 2026-12-11.\n\nYou are lead.");
});

test("an empty time zone is this machine's", async (t) => {
  covers(t, "date-time.timeZone:empty");
  const { feature } = await clocked(t, "2026-12-10T12:00:00Z");
  const h = await harness(t, { features: [feature], options: options({ timeZone: "" }), script: [say("Hi.")] });
  await h.send("Hello.");
  const local = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.parse("2026-12-10T12:00:00Z"));
  assert.equal(systemText(h.requests()[0]).split("\n")[0], `The current date is ${local}.`);
});

test("a date line in the agent's prompt is removed, leaving one with today's date", async (t) => {
  covers(t, "date-time#one-date-line");
  const { feature } = await clocked(t, "2026-12-10T12:00:00Z");
  const h = await harness(t, { features: [feature], options: options(), agents: [{ prompt: "The current date is 2020-01-01.\nBe brief." }], script: [say("Hi.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), "The current date is 2026-12-10.\n\nBe brief.");
});

test("after midnight the new date arrives as an update of the date section alone", async (t) => {
  covers(t, "date-time#midnight");
  const { clock, feature } = await clocked(t, "2026-12-10T23:59:00Z");
  const h = await harness(t, { features: [feature], options: options(), script: [say("One."), say("Two.")] });
  await h.send("Hello.");
  await clock.set("2026-12-11T00:01:00Z");
  await h.send("Again.");
  const [first, second] = h.requests();
  assert.equal(systemText(second), systemText(first), "the cached system message is unchanged");
  assert.equal(userTexts(second).at(-2), "<system-reminder>\nThe following replaces the earlier instructions from littlewhale:date.\n\nThe current date is 2026-12-11.\n</system-reminder>");
});

test("under env-block the date is Kilo Code's line in an <env> block", async (t) => {
  covers(t, "date-time.datePlacement:env-block", "date-time#env-date");
  const { feature } = await clocked(t, "2026-12-10T12:00:00Z");
  const h = await harness(t, { features: [feature], options: options({ datePlacement: "env-block" }), script: [say("Hi.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), "<env>\n  Today's date: Thu Dec 10 2026\n</env>\n\nYou are lead.");
});

test("under off no date reaches the model", async (t) => {
  covers(t, "date-time.datePlacement:off", "date-time#off-no-date");
  const { feature } = await clocked(t, "2026-12-10T12:00:00Z");
  const h = await harness(t, { features: [feature], options: options({ datePlacement: "off" }), script: [say("Hi.")] });
  await h.send("Hello.");
  const sent = JSON.stringify(h.requests()[0].body.messages);
  assert.ok(!sent.includes("2026"), sent);
});

test("clock messages come at most once per interval, and before every step with 0", async (t) => {
  covers(t, "date-time.datePlacement:clock-messages", "date-time.clockRefreshMinutes:typical", "date-time.clockRefreshMinutes:min", "date-time#clock-refresh");
  const { clock, feature } = await clocked(t, "2026-12-10T12:00:00Z");
  const h = await harness(t, {
    features: [feature],
    options: options({ datePlacement: "clock-messages", clockRefreshMinutes: 10 }),
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "a" },
    script: [call("read", { file_path: "a.txt" }), say("One."), say("Two.")],
  });
  await h.send("Read a.txt.");
  const clocks = (request) => userTexts(request).filter((text) => CLOCK.test(text));
  assert.deepEqual(clocks(h.requests()[1]), [
    "Time sampled while preparing turn 1, step 1: 2026-12-10T12:00:00+00:00[UTC]\nBrowser time zone for this request: unavailable. Ask the user to clarify otherwise-unqualified dates and times.\nElapsed since the preceding model-visible message: unavailable.",
  ], "a step within the interval gets none");
  await clock.set("2026-12-10T12:11:00Z");
  await h.send("Again.");
  assert.equal(clocks(h.requests()[2]).length, 2, "a step past the interval gets one more");
  assert.match(clocks(h.requests()[2])[1], /^Time sampled while preparing turn 2, step 1: 2026-12-10T12:11:00\+00:00\[UTC\]/);

  const every = await clocked(t, "2026-12-10T12:00:00Z");
  const zero = await harness(t, {
    features: [every.feature],
    options: options({ datePlacement: "clock-messages", clockRefreshMinutes: 0 }),
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "a" },
    script: [call("read", { file_path: "a.txt" }), say("One.")],
  });
  await zero.send("Read a.txt.");
  assert.equal(clocks(zero.requests()[1]).length, 2, "every step gets one");
  assert.match(clocks(zero.requests()[1])[1], /step 2: .*\nElapsed since the preceding step context: 0s\.$/s);
});

test("the longest interval sends one clock message in a day of steps", async (t) => {
  covers(t, "date-time.clockRefreshMinutes:max");
  const { clock, feature } = await clocked(t, "2026-12-10T00:00:00Z");
  const h = await harness(t, { features: [feature], options: options({ datePlacement: "clock-messages", clockRefreshMinutes: 1440 }), script: [say("One."), say("Two.")] });
  await h.send("Hello.");
  await clock.set("2026-12-10T23:00:00Z");
  await h.send("Again.");
  assert.equal(userTexts(h.requests()[1]).filter((text) => CLOCK.test(text)).length, 1);
});

test("under env-block the date joins the environment feature's <env> block", async (t) => {
  covers(t, "date-time#env-date");
  const { feature } = await clocked(t, "2026-12-10T12:00:00Z");
  const h = await harness(t, {
    features: [feature, "environment-context"],
    options: { ...options({ datePlacement: "env-block" }), "environment-context": { environmentBlock: "system-env", perMessageDetails: false, references: [] } },
    script: [say("Hi.")],
  });
  await h.send("Hello.");
  const text = systemText(h.requests()[0]);
  assert.match(text, /  Platform: [a-z0-9]+\n  Today's date: Thu Dec 10 2026\n<\/env>$/);
  assert.equal(text.match(/<env>/g).length, 1);
});
