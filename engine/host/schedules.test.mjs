import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { manualClock } from "../features/scheduling/clock.mjs";
import { importDsh } from "../runtime/dsh.mjs";
import { createScheduler } from "./schedules.mjs";

const { RRule } = await importDsh("util/time/lib/index.js");
const parseRule = (expression) => RRule.parse(expression);
const START = Date.parse("2026-12-11T09:00:00.000Z");
const LIMITS = { minSeconds: 10, horizonDays: 7, maxPerSession: 2, missed: "latest", timeoutSeconds: 60, notice: true };
const ONCE_IN = (seconds) => `DTSTART:${new Date(START + seconds * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "")}\nRRULE:FREQ=DAILY;COUNT=1`;
const EVERY_MINUTE = "DTSTART:20261211T090000Z\nRRULE:FREQ=MINUTELY";
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** A scheduler over a temporary file, with a manual clock, recording its events. */
function setup(t, { clock = manualClock(START), folder = mkdtempSync(join(tmpdir(), "lw-schedules-")) } = {}) {
  const events = [];
  const scheduler = createScheduler({ file: join(folder, "schedules.json"), clock, parseRule, emit: (type, data) => events.push({ type, ...data }) });
  t.after(() => scheduler.close());
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return { scheduler, clock, events, folder };
}

/** An open node that records its deliveries and stops. */
function node(session) {
  const delivered = [];
  const stopped = [];
  return { delivered, stopped, handle: { session: () => session, deliver: async (params) => delivered.push(params), stop: async (s) => stopped.push(s) } };
}

const create = (scheduler, fields = {}) => scheduler.request("n1", { op: "create", session: "s1", title: "Check", prompt: "Check the build.", rrule: ONCE_IN(60), limits: LIMITS, ...fields });

test("a schedule created is stored in the file and listed", (t) => {
  const { scheduler, folder } = setup(t);
  const { schedule } = create(scheduler);
  assert.equal(schedule.scheduledAt, "2026-12-11T09:01:00.000Z");
  assert.equal(JSON.parse(readFileSync(join(folder, "schedules.json"), "utf8")).schedules[0].id, schedule.id);
  assert.equal(scheduler.list().length, 1);
  assert.equal(scheduler.request("n1", { op: "list" }).total, 1);
});

test("a due schedule is delivered to the open node that holds its session, and the next waits for the run's end", async (t) => {
  const { scheduler, clock, events } = setup(t);
  const open = node("s1");
  scheduler.attach("n1", open.handle);
  const { schedule } = create(scheduler, { rrule: EVERY_MINUTE, limits: { ...LIMITS, timeoutSeconds: null } });
  clock.advance(60_000);
  await tick();
  assert.equal(open.delivered.length, 1);
  assert.match(open.delivered[0].text, /^\[scheduled cron task\] Check the build\./);
  clock.advance(60_000);
  await tick();
  assert.equal(open.delivered.length, 1, "no second delivery while the first runs");
  scheduler.done({ id: schedule.id, scheduledAt: open.delivered[0].scheduledAt, status: "completed" });
  await tick();
  assert.equal(open.delivered.length, 2);
  assert.equal(events.find((event) => event.type === "schedule-run").status, "completed");
});

test("a due schedule whose session no open node holds is announced once with schedule-due", async (t) => {
  const { scheduler, clock, events } = setup(t);
  create(scheduler);
  clock.advance(61_000);
  await tick();
  clock.advance(1000);
  await tick();
  assert.deepEqual(events.filter((event) => event.type === "schedule-due").map((event) => event.session), ["s1"]);
  const open = node("s1");
  scheduler.attach("n1", open.handle);
  await tick();
  assert.equal(open.delivered.length, 1);
});

test("a run past its limit is stopped and recorded as a timeout", async (t) => {
  const { scheduler, clock, events } = setup(t);
  const open = node("s1");
  scheduler.attach("n1", open.handle);
  create(scheduler);
  clock.advance(60_000);
  await tick();
  clock.advance(60_000);
  await tick();
  assert.deepEqual(open.stopped, ["s1"]);
  assert.equal(events.find((event) => event.type === "schedule-run").status, "timeout");
  assert.equal(scheduler.list()[0].history.at(-1).status, "timeout");
});

test("too many schedules in one session are refused, and a delete is idempotent", (t) => {
  const { scheduler } = setup(t);
  const { schedule } = create(scheduler);
  create(scheduler);
  assert.deepEqual(create(scheduler).error, { code: "too_many", message: "A session can hold at most 2 pending scheduled tasks" });
  assert.deepEqual(scheduler.request("n1", { op: "edit", id: schedule.id, action: "delete", limits: LIMITS }), { id: schedule.id, deleted: true });
  assert.deepEqual(scheduler.request("n1", { op: "edit", id: schedule.id, action: "delete", limits: LIMITS }), { id: schedule.id, code: "schedule_not_found" });
});

test("bad fields are refused with DeepSeek Harness's codes, and a stale edit is a conflict", (t) => {
  const { scheduler } = setup(t);
  assert.equal(create(scheduler, { rrule: "every day" }).error.code, "invalid_rule");
  assert.equal(create(scheduler, { prompt: " " }).error.code, "invalid_prompt");
  const { schedule } = create(scheduler);
  assert.deepEqual(scheduler.request("n1", { op: "edit", id: schedule.id, action: "update", patch: { title: "New" }, expectedUpdatedAt: "2020-01-01T00:00:00.000Z", limits: LIMITS }), { id: schedule.id, code: "schedule_conflict" });
  const paused = scheduler.request("n1", { op: "edit", id: schedule.id, action: "update", patch: { active: false }, limits: LIMITS });
  assert.equal(paused.schedule.status, "paused");
});

test("after a restart a recurring schedule owes the occurrences its policy keeps, and a future one fires at its time", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "lw-schedules-"));
  const clock = manualClock(START);
  const first = setup(t, { clock, folder });
  create(first.scheduler, { rrule: EVERY_MINUTE, limits: { ...LIMITS, missed: "all" } });
  create(first.scheduler, { session: "s2", rrule: ONCE_IN(600) });
  first.scheduler.close();
  clock.set(START + 3.5 * 60_000);
  const second = setup(t, { clock, folder });
  const [recurring, later] = second.scheduler.list();
  assert.equal(recurring.due.length, 3);
  assert.deepEqual(later.due, []);
  clock.advance(600_000);
  await tick();
  assert.ok(second.events.some((event) => event.type === "schedule-due" && event.session === "s2"));
});

test("a schedule for a new session is handed to the client with schedule-due", async (t) => {
  const { scheduler, clock, events } = setup(t);
  create(scheduler, { target: "new" });
  clock.advance(60_000);
  await tick();
  const due = events.find((event) => event.type === "schedule-due");
  assert.equal(due.session, null);
  assert.equal(due.text, "Check the build.");
  assert.equal(scheduler.list()[0].history[0].status, "handed");
});

test("a cancelled schedule never fires", async (t) => {
  const { scheduler, clock, events } = setup(t);
  const { schedule } = create(scheduler);
  assert.equal(scheduler.cancel(schedule.id), true);
  assert.equal(scheduler.cancel(schedule.id), false);
  clock.advance(120_000);
  await tick();
  assert.equal(events.length, 0);
});
