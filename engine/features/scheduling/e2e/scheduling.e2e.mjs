// The scheduling feature and the schedule family through the public API, on the scripted model and a clock the
// test moves: the engine keeps an agent's schedules, delivers a due one to the open node that holds its session as
// an unattended turn, announces it with the engine's schedule-due event when no node holds it, stops a run past
// its limit, and after a restart delivers what the missed-occurrence policy keeps.
import assert from "node:assert/strict";
import { createEngine } from "../../../index.mjs";
import { mountsOf } from "../../../testing/harness.mjs";
import { call, covers, harness, lastUserText, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { manualClock } from "../clock.mjs";

const START = Date.parse("2026-12-11T09:00:00.000Z");
const EVERY_MINUTE = "DTSTART:20261211T090000Z\nRRULE:FREQ=MINUTELY";

/** A one-time RRULE `seconds` after the start. */
function once(seconds) {
  return `DTSTART:${new Date(START + seconds * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "")}\nRRULE:FREQ=DAILY;COUNT=1`;
}

/** The arguments of schedule_create for this session. */
const task = (rrule, prompt = "Check the build.") => ({ title: "Check the build", prompt, rrule, target: "this_session" });

/** The engine's events of one type, from now on. */
function engineEvents(engine, type) {
  const seen = [];
  engine.on(type, (event) => seen.push(event));
  return seen;
}

/** Resolve once a list holds an item that matches. */
async function until(list, match = () => true, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (!list.some(match)) {
    if (Date.now() > deadline) throw new Error("The event did not come.");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return list.find(match);
}

/** A node whose lead may schedule, on a clock the test moves. */
async function scheduling(t, { options = {}, tools = ["schedule_create"], ...rest } = {}) {
  const clock = manualClock(START);
  const h = await harness(t, { features: ["scheduling"], agents: [{ tools }], options: { scheduling: { agentWakeups: true, ...options } }, clock, ...rest });
  return { h, clock, runs: engineEvents(h.engine, "schedule-run"), due: engineEvents(h.engine, "schedule-due") };
}

/**
 * Close the harness's engine, move the clock while it is down, and open a second engine on its home, as after a
 * restart. The test closes the second engine itself before it ends, so that it is closed before the harness removes
 * the folders its nodes work in; the hook is a fallback for a test that failed first.
 */
async function restart(t, h, clock, spec, down) {
  await h.engine.close();
  down();
  const mounts = mountsOf(spec, h.definition);
  const engine = await createEngine({ home: h.home, clock, features: mounts.features, families: mounts.families });
  t.after(() => engine.close());
  return engine;
}

test("a one-time task fires as one unattended message in its session, sooner times raised to the minimum", async (t) => {
  covers(t, "tool.schedule_create:valid", "scheduling#min-raised", "scheduling#fires-message", "scheduling.minWakeupSeconds:typical", "scheduling.agentWakeups:on",
    "scheduling.unattendedNotice:on", "scheduling.unattendedRunTimeoutSeconds:typical", "scheduling.maxWakeupsPerSession:typical", "scheduling.unattendedTools:all");
  const { h, clock, runs } = await scheduling(t, {
    options: { minWakeupSeconds: 10, unattendedRunTimeoutSeconds: 1200, maxWakeupsPerSession: 10, unattendedTools: "all" },
    script: [call("schedule_create", task(once(5))), say("Scheduled."), say("The build is green.")],
  });
  await h.send("Check the build in five seconds.");
  const [created, notice] = h.lastToolResult().text.split("\n\n");
  const schedule = JSON.parse(created);
  assert.equal(schedule.scheduledAt, "2026-12-11T09:00:10.000Z");
  assert.equal(notice, "The requested time is under the 10-second minimum and was raised to it.");
  clock.advance(10_000);
  await h.requested(3);
  assert.equal(lastUserText(h.requests()[2]), `[scheduled wakeup] Check the build.\n\n(No user is present. You scheduled this wakeup yourself as ${schedule.id}, due 2026-12-11T09:00:10.000Z.)`);
  assert.deepEqual(toolNames(h.requests()[2]), ["schedule_create"]);
  const run = await until(runs);
  assert.equal(run.status, "completed");
});

test("with the smallest minimum a near task keeps its time, and with the largest it is raised to an hour", async (t) => {
  covers(t, "scheduling.minWakeupSeconds:min", "scheduling.minWakeupSeconds:max");
  const near = await scheduling(t, { options: { minWakeupSeconds: 1 }, script: [call("schedule_create", task(once(5))), say("Scheduled.")] });
  await near.h.send("In five seconds.");
  assert.equal(JSON.parse(near.h.lastToolResult().text).scheduledAt, "2026-12-11T09:00:05.000Z");
  const far = await scheduling(t, { options: { minWakeupSeconds: 3600 }, script: [call("schedule_create", task(once(5))), say("Scheduled.")] });
  await far.h.send("In five seconds.");
  assert.match(far.h.lastToolResult().text, /"scheduledAt":"2026-12-11T10:00:00.000Z"[\s\S]*under the 3600-second minimum/);
});

test("a task beyond the horizon is pulled back to it, and without a horizon keeps its time", async (t) => {
  covers(t, "scheduling.wakeupHorizonDays:typical", "scheduling.wakeupHorizonDays:unlimited");
  const ten = once(10 * 86_400);
  const limited = await scheduling(t, { options: { wakeupHorizonDays: 7 }, script: [call("schedule_create", task(ten)), say("Scheduled.")] });
  await limited.h.send("In ten days.");
  assert.match(limited.h.lastToolResult().text, /"scheduledAt":"2026-12-18T09:00:00.000Z"[\s\S]*beyond the 7-day horizon/);
  const open = await scheduling(t, { options: { wakeupHorizonDays: null }, script: [call("schedule_create", task(ten)), say("Scheduled.")] });
  await open.h.send("In ten days.");
  assert.equal(JSON.parse(open.h.lastToolResult().text).scheduledAt, "2026-12-21T09:00:00.000Z");
});

test("the shortest and the longest horizons are taken", async (t) => {
  covers(t, "scheduling.wakeupHorizonDays:min", "scheduling.wakeupHorizonDays:max");
  const short = await scheduling(t, { options: { wakeupHorizonDays: 1 }, script: [call("schedule_create", task(once(2 * 86_400))), say("Scheduled.")] });
  await short.h.send("In two days.");
  assert.match(short.h.lastToolResult().text, /beyond the 1-day horizon/);
  const long = await scheduling(t, { options: { wakeupHorizonDays: 366 }, script: [call("schedule_create", task(once(2 * 86_400))), say("Scheduled.")] });
  await long.h.send("In two days.");
  assert.equal(JSON.parse(long.h.lastToolResult().text).scheduledAt, "2026-12-13T09:00:00.000Z");
});

test("one task more than the session may hold is refused with too_many", async (t) => {
  covers(t, "scheduling#too-many", "tool.schedule_create:limits", "scheduling.maxWakeupsPerSession:min");
  const { h } = await scheduling(t, { options: { maxWakeupsPerSession: 1 }, script: [call("schedule_create", task(once(60))), call("schedule_create", task(once(120))), say("One refused.")] });
  await h.send("Schedule two checks.");
  assert.equal(h.lastToolResult().text, '{"code":"too_many","message":"A session can hold at most 1 pending scheduled tasks"}');
});

test("a task that comes due while the agent works runs as the next turn", async (t) => {
  covers(t, "scheduling#busy-waits", "scheduling.maxWakeupsPerSession:max", "scheduling.unattendedNotice:off");
  const { promise: fired, resolve } = Promise.withResolvers();
  const { h, clock } = await scheduling(t, {
    options: { maxWakeupsPerSession: 100, unattendedNotice: false },
    script: [call("schedule_create", task(once(60), "Status report now.")), say("Scheduled."), say("Working.", { until: () => fired }), say("Status: fine.")],
  });
  await h.send("Report the status in a minute.");
  const working = h.send("Work on the page.");
  await h.requested(3);
  clock.advance(60_000);
  await until([0], () => h.engine.schedules()[0].running !== null);
  // The host's delivery is a bridge request; give it the moment it takes to reach the agent's queue.
  await new Promise((done) => setTimeout(done, 300));
  resolve();
  await working;
  await h.requested(4);
  const userMessages = (request) => request.body.messages.filter((message) => message.role === "user").map((message) => JSON.stringify(message.content));
  assert.ok(!userMessages(h.requests()[2]).some((text) => text.includes("Status report now.")), "the running turn did not take the task in");
  assert.equal(lastUserText(h.requests()[3]), "Status report now.");
});

test("a task due while no node holds its session is announced, and delivered when the session is opened again", async (t) => {
  covers(t, "scheduling#closed-node-event");
  const { h, clock, due } = await scheduling(t, { script: [call("schedule_create", task(once(60))), say("Scheduled."), say("Checked.")] });
  await h.send("Check the build in a minute.");
  const session = h.node.session;
  await h.node.close();
  clock.advance(60_000);
  const event = await until(due);
  assert.equal(event.session, session);
  assert.match(event.text, /^\[scheduled wakeup\] Check the build\./);
  h.node = await h.open({ session });
  await h.requested(3);
  assert.match(lastUserText(h.requests()[2]), /^\[scheduled wakeup\] Check the build\./);
});

test("a task due while the client holds the node's deliveries waits, and runs once they are released", async (t) => {
  covers(t, "scheduling#client-hold");
  const { h, clock, due, runs } = await scheduling(t, { script: [call("schedule_create", task(once(60))), say("Scheduled."), say("Checked.")] });
  await h.send("Check the build in a minute.");
  assert.deepEqual(h.node.holdSchedules(true), { held: true });
  clock.advance(60_000);
  await new Promise((done) => setTimeout(done, 500));
  assert.equal(h.requests().length, 2, "nothing ran while held");
  assert.deepEqual(due, [], "a held node keeps the task: no client is told to open its session");
  assert.equal(h.engine.schedules()[0].due.length, 1);
  assert.deepEqual(h.node.holdSchedules(false), { held: false });
  await h.requested(3);
  assert.match(lastUserText(h.requests()[2]), /^\[scheduled wakeup\] Check the build\./);
  assert.equal((await until(runs)).status, "completed");
});

test("after a restart, an overdue one-time task is due at once and a later one fires at its time", async (t) => {
  covers(t, "scheduling#restart-overdue", "scheduling#restart-future", "scheduling.maxWakeupsPerSession:unlimited");
  const spec = { features: ["scheduling"], agents: [{ tools: ["schedule_create"] }] };
  const { h, clock } = await scheduling(t, {
    options: { maxWakeupsPerSession: null },
    script: [call("schedule_create", task(once(60), "First.")), call("schedule_create", task(once(600), "Second.")), say("Scheduled."), say("Did the first."), say("Did the second.")],
  });
  await h.send("Schedule two things.");
  const session = h.node.session;
  await h.node.close();
  const engine = await restart(t, h, clock, spec, () => clock.advance(120_000));
  const due = engineEvents(engine, "schedule-due");
  await until(due, (event) => /First\./.test(event.text));
  const runs = engineEvents(engine, "schedule-run");
  await engine.open(h.request({ session }));
  await h.requested(4);
  assert.match(lastUserText(h.requests()[3]), /^\[scheduled wakeup\] First\./);
  await until(runs, (run) => run.status === "completed");
  clock.advance(480_000);
  await h.requested(5);
  assert.match(lastUserText(h.requests()[4]), /^\[scheduled wakeup\] Second\./);
  await until(runs, (run) => run.status === "completed" && run.scheduledAt === "2026-12-11T09:10:00.000Z");
  await engine.close();
});

/** Create a task every minute, close the engine for three and a half minutes (three occurrences), and return the restarted schedules. */
async function missed(t, policy) {
  const spec = { features: ["scheduling"], agents: [{ tools: ["schedule_create"] }] };
  const { h, clock } = await scheduling(t, { options: { missedOccurrences: policy }, script: [call("schedule_create", task(EVERY_MINUTE)), say("Scheduled.")] });
  await h.send("Check every minute.");
  await h.node.close();
  const engine = await restart(t, h, clock, spec, () => clock.set(START + 3.5 * 60_000));
  const schedules = engine.schedules();
  await engine.close();
  return schedules;
}

test("a recurring task that missed three occurrences owes the latest one under latest", async (t) => {
  covers(t, "scheduling#missed-policy", "scheduling.missedOccurrences:latest");
  const [schedule] = await missed(t, "latest");
  assert.deepEqual(schedule.due, ["2026-12-11T09:03:00.000Z"]);
});

test("a recurring task that missed three occurrences owes none under skip", async (t) => {
  covers(t, "scheduling.missedOccurrences:skip");
  const [schedule] = await missed(t, "skip");
  assert.deepEqual(schedule.due, []);
  assert.equal(schedule.scheduledAt, "2026-12-11T09:04:00.000Z");
});

test("a recurring task that missed three occurrences owes each under all", async (t) => {
  covers(t, "scheduling.missedOccurrences:all");
  const [schedule] = await missed(t, "all");
  assert.deepEqual(schedule.due, ["2026-12-11T09:01:00.000Z", "2026-12-11T09:02:00.000Z", "2026-12-11T09:03:00.000Z"]);
});

test("a scheduled run past its limit is stopped and recorded as a timeout", async (t) => {
  covers(t, "scheduling#run-timeout", "scheduling.unattendedRunTimeoutSeconds:min");
  const { promise: never, resolve } = Promise.withResolvers();
  t.after(resolve);
  const { h, clock, runs } = await scheduling(t, { options: { unattendedRunTimeoutSeconds: 60 }, script: [call("schedule_create", task(once(60))), say("Scheduled."), say("Still checking.", { until: () => never })] });
  await h.send("Check in a minute.");
  clock.advance(60_000);
  await h.requested(3);
  clock.advance(60_000);
  const run = await until(runs);
  assert.equal(run.status, "timeout");
  await h.seen("session", (event) => event.event.type === "turn/end" && event.event.data?.reason?.kind === "aborted");
  assert.equal(h.engine.schedules()[0].history.at(-1).status, "timeout");
});

test("the longest run limit and no limit let a run finish", async (t) => {
  covers(t, "scheduling.unattendedRunTimeoutSeconds:max", "scheduling.unattendedRunTimeoutSeconds:unlimited");
  for (const limit of [86_400, null]) {
    const { h, clock, runs } = await scheduling(t, { options: { unattendedRunTimeoutSeconds: limit }, script: [call("schedule_create", task(once(60))), say("Scheduled."), say("Done.")] });
    await h.send("Check in a minute.");
    clock.advance(60_000);
    assert.equal((await until(runs)).status, "completed");
  }
});

test("under read-only-web-mcp a scheduled run offers no other tool, and a call of one is refused", async (t) => {
  covers(t, "scheduling#run-tools", "scheduling.unattendedTools:read-only-web-mcp");
  const { h, clock } = await scheduling(t, {
    tools: ["schedule_create", "write"],
    options: { unattendedTools: "read-only-web-mcp" },
    script: [call("schedule_create", task(once(60))), say("Scheduled."), call("write", { file_path: "x.txt", content: "x" }), say("Could not write.")],
  });
  await h.send("Check in a minute.");
  assert.deepEqual(toolNames(h.requests()[0]).sort(), ["schedule_create", "write"]);
  clock.advance(60_000);
  await h.requested(4);
  assert.deepEqual(toolNames(h.requests()[2]), []);
  assert.equal(toolResults(h.requests()[3]).at(-1).text, "Error: write was refused: a scheduled run may only use web search and MCP tools.");
});

test("a scheduled run's question is refused with a sentence saying no user is present", async (t) => {
  covers(t, "scheduling#no-questions");
  const { h, clock } = await scheduling(t, {
    features: ["scheduling", "user-questions"],
    tools: ["schedule_create", "ask_user_question"],
    client: { questions: true },
    answer: () => ({ answers: [] }),
    script: [call("schedule_create", task(once(60))), say("Scheduled."), call("ask_user_question", { questions: [{ id: "q", question: "Which branch?" }] }), say("Main.")],
  });
  await h.send("Check in a minute.");
  clock.advance(60_000);
  await h.requested(4);
  assert.match(toolResults(h.requests()[3]).at(-1).text, /No user is present: this turn was started by a schedule\. Continue without asking/);
  assert.equal(h.eventsOf("interaction").length, 0);
});

test("schedule_list, schedule_view, and schedule_edit list, show, and change a task; a second delete finds none", async (t) => {
  covers(t, "tool.schedule_list:valid", "tool.schedule_view:valid", "tool.schedule_edit:valid", "tool.schedule_view:failure", "tool.schedule_edit:failure", "scheduling#delete-idempotent");
  const id = (request) => JSON.parse(toolResults(request).find((result) => result.text.startsWith('{"id"')).text.split("\n\n")[0]).id;
  const { h } = await scheduling(t, {
    tools: ["schedule_create", "schedule_list", "schedule_view", "schedule_edit"],
    script: [
      call("schedule_create", task(once(60))),
      call("schedule_list", {}),
      (request) => call("schedule_view", { id: id(request) }),
      (request) => call("schedule_edit", { id: id(request), action: "update", title: "Check the deploy" }),
      (request) => call("schedule_edit", { id: id(request), action: "delete" }),
      (request) => call("schedule_edit", { id: id(request), action: "delete" }),
      call("schedule_view", { id: "sched-none" }),
      say("Done."),
    ],
  });
  await h.send("Manage my tasks.");
  const [created, list, view, edit, deleted, again, missing] = toolResults(h.requests().at(-1)).map((result) => result.text);
  const schedule = JSON.parse(created);
  assert.equal(JSON.parse(list).total, 1);
  assert.equal(JSON.parse(view).id, schedule.id);
  assert.equal(JSON.parse(edit).title, "Check the deploy");
  assert.deepEqual(JSON.parse(deleted), { id: schedule.id, deleted: true });
  assert.deepEqual(JSON.parse(again), { id: schedule.id, code: "schedule_not_found" });
  assert.deepEqual(JSON.parse(missing), { id: "sched-none", code: "schedule_not_found" });
});

test("a rule that cannot be read, and an update without fields, come back as DeepSeek Harness's errors", async (t) => {
  covers(t, "tool.schedule_create:invalid-arguments", "tool.schedule_edit:invalid-arguments");
  const { h } = await scheduling(t, {
    tools: ["schedule_create", "schedule_edit"],
    script: [call("schedule_create", task("every day at nine")), call("schedule_edit", { id: "sched-x", action: "update" }), say("Errors.")],
  });
  await h.send("Schedule it.");
  const [rule, update] = toolResults(h.requests().at(-1)).map((result) => JSON.parse(result.text));
  assert.equal(rule.code, "invalid_rule");
  assert.deepEqual(update, { code: "invalid_selector", message: "update requires at least one of title, prompt, rrule, target, or active." });
});

test("a subagent's schedule_create is refused as DeepSeek Harness refuses it", async (t) => {
  covers(t, "tool.schedule_create:boundary");
  const { h } = await scheduling(t, {
    features: ["scheduling", "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["schedule_create"] }],
    agentOptions: { coder: { scheduling: { agentWakeups: true } } },
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    script: { lead: [call("subagent", { description: "schedule", prompt: "Schedule a check.", agent: "coder" }), say("Done.")], coder: [call("schedule_create", task(once(60))), say("Refused.")] },
  });
  await h.send("Have the coder schedule a check.");
  assert.equal(toolResults(h.requests("coder")[1]).at(-1).text, '{"code":"subagent_session","message":"A delegated subagent cannot use scheduled tasks."}');
  assert.deepEqual(h.engine.schedules(), []);
});

test("without agentWakeups the schedule tools are not offered, and a note says so", async (t) => {
  covers(t, "tool.schedule_create:unavailable", "scheduling.agentWakeups:off");
  const { h } = await scheduling(t, { options: { agentWakeups: false }, script: [say("Hi.")] });
  assert.deepEqual(h.node.notes, ["The tool schedule_create is not offered to Lead: the harness does not let it schedule tasks (agentWakeups is off)."]);
});

test("the client lists the engine's tasks and cancels one, which then never fires", async (t) => {
  covers(t, "scheduling#client-cancel");
  const { h, clock, runs, due } = await scheduling(t, { script: [call("schedule_create", task(once(60))), say("Scheduled.")] });
  await h.send("Check in a minute.");
  const [schedule] = h.engine.schedules();
  assert.equal(schedule.session, h.node.session);
  assert.deepEqual(h.engine.cancelSchedule(schedule.id), { cancelled: true });
  assert.deepEqual(h.engine.cancelSchedule(schedule.id), { cancelled: false });
  clock.advance(120_000);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(h.requests().length, 2);
  assert.deepEqual([runs.length, due.length], [0, 0]);
});

test("two agents of one harness differ in agentWakeups: only the one with it is offered the schedule tools", async (t) => {
  covers(t, "scheduling.agentWakeups:per-agent");
  const { h } = await scheduling(t, {
    agents: [{ tools: ["schedule_list"] }, { id: "helper", tools: ["schedule_list"] }],
    agentOptions: { helper: { scheduling: { agentWakeups: false } } },
    script: [say("Hi.")],
  });
  assert.deepEqual(h.node.notes, ["The tool schedule_list is not offered to Helper: the harness does not let it schedule tasks (agentWakeups is off)."]);
  await h.send("Hi.");
  assert.deepEqual(toolNames(h.requests()[0]), ["schedule_list"]);
});
