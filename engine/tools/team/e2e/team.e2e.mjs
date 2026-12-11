// The team family through the public API, on the scripted model: the lead's shared task board, which Team mode,
// switched on for the root session, makes available from the first step.
import assert from "node:assert/strict";
import { call, covers, harness, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";

const TEAM_TOOLS = ["team_task_create", "team_task_get", "team_task_list", "team_task_update"];

/** A task the lead creates first in most tests. */
const TASK = { subject: "Write the tests", description: "Cover every class of the board.", write_scopes: ["tests/"] };

/** Run the lead with the team tools through `calls`; resolve with the harness and each tool result's text. */
async function onBoard(t, calls, agents = [{ tools: TEAM_TOOLS }]) {
  const h = await harness(t, { agents, script: [...calls, say("Done.")] });
  await h.send("Plan the work on the board.");
  return { h, texts: toolResults(h.requests().at(-1)).map((result) => result.text) };
}

test("team_task_create adds a pending task the board shows as ready, and the lead reads the team's guidance", async (t) => {
  covers(t, "tool.team_task_create:valid");
  const { h, texts } = await onBoard(t, [call("team_task_create", TASK)]);
  assert.deepEqual(JSON.parse(texts[0]), {
    id: "task-1", revision: 1, subject: "Write the tests", description: "Cover every class of the board.", status: "pending", blockedBy: [], writeScopes: ["tests"], ready: true, writeScopeWarnings: [],
  });
  assert.deepEqual(toolNames(h.requests()[0]).sort(), TEAM_TOOLS);
  assert.match(systemText(h.requests()[0]), /The Team Lead and all teammates share the same working directory and filesystem\./);
});

test("an agent without the team tools does not read the team's guidance", async (t) => {
  covers(t, "tool.team_task_create:valid");
  const { h } = await onBoard(t, [], [{ tools: [] }, { tools: TEAM_TOOLS }]);
  assert.doesNotMatch(systemText(h.requests()[0]), /Team Lead/);
});

test("a task without a description comes back as an error naming it", async (t) => {
  covers(t, "tool.team_task_create:invalid-arguments");
  const { texts } = await onBoard(t, [call("team_task_create", { subject: "Half a task" })]);
  assert.equal(texts[0], 'Error: invalid arguments: missing required property "description"');
});

test("a write scope outside the workspace is refused", async (t) => {
  covers(t, "tool.team_task_create:boundary");
  const { texts } = await onBoard(t, [call("team_task_create", { ...TASK, write_scopes: ["/etc"] }), call("team_task_create", { ...TASK, write_scopes: ["../up"] }), call("team_task_list", {})]);
  assert.equal(texts[0], 'Error: invalid workspace-relative write scope "/etc"');
  assert.equal(texts[1], 'Error: invalid workspace-relative write scope "../up"');
  assert.deepEqual(JSON.parse(texts[2]), { tasks: [] });
});

test("team_task_get returns one task by its id", async (t) => {
  covers(t, "tool.team_task_get:valid");
  const { texts } = await onBoard(t, [call("team_task_create", TASK), call("team_task_get", { task_id: "task-1" })]);
  assert.deepEqual(JSON.parse(texts[1]), JSON.parse(texts[0]));
});

test("team_task_get of a task that does not exist says so", async (t) => {
  covers(t, "tool.team_task_get:failure");
  const { texts } = await onBoard(t, [call("team_task_get", { task_id: "task-9" })]);
  assert.equal(texts[0], 'Error: team task "task-9" not found');
});

test("team_task_list lists the board's tasks", async (t) => {
  covers(t, "tool.team_task_list:valid");
  const { texts } = await onBoard(t, [call("team_task_create", TASK), call("team_task_create", { subject: "Review", description: "Read the tests." }), call("team_task_list", {})]);
  assert.deepEqual(JSON.parse(texts[2]).tasks.map((task) => task.subject), ["Write the tests", "Review"]);
});

test("team_task_list filters by status", async (t) => {
  covers(t, "tool.team_task_list:filters");
  const { texts } = await onBoard(t, [
    call("team_task_create", TASK),
    call("team_task_create", { subject: "Review", description: "Read the tests." }),
    call("team_task_update", { task_id: "task-1", expected_revision: 1, action: "claim" }),
    call("team_task_list", { status: "in_progress" }),
    call("team_task_list", { status: "completed" }),
  ]);
  assert.deepEqual(JSON.parse(texts[3]).tasks.map((task) => task.id), ["task-1"]);
  assert.deepEqual(JSON.parse(texts[4]), { tasks: [] });
});

test("team_task_update claims a task and completes it, one revision at a time", async (t) => {
  covers(t, "tool.team_task_update:valid");
  const { texts } = await onBoard(t, [
    call("team_task_create", TASK),
    call("team_task_update", { task_id: "task-1", expected_revision: 1, action: "claim" }),
    call("team_task_update", { task_id: "task-1", expected_revision: 2, action: "complete" }),
  ]);
  const claimed = JSON.parse(texts[1]);
  assert.equal(claimed.status, "in_progress");
  assert.equal(claimed.owner, "lead");
  assert.equal(claimed.revision, 2);
  assert.equal(JSON.parse(texts[2]).status, "completed");
});

test("an action the board does not know comes back as an error listing the actions", async (t) => {
  covers(t, "tool.team_task_update:invalid-arguments");
  const { texts } = await onBoard(t, [call("team_task_create", TASK), call("team_task_update", { task_id: "task-1", expected_revision: 1, action: "finish" })]);
  assert.equal(texts[1], 'Error: invalid arguments: "action" must be one of ["claim","release","edit","set_dependencies","complete","reopen","reassign","delete"]');
});

test("an update against a stale revision is refused and changes nothing", async (t) => {
  covers(t, "tool.team_task_update:failure");
  const { texts } = await onBoard(t, [
    call("team_task_create", TASK),
    call("team_task_update", { task_id: "task-1", expected_revision: 1, action: "claim" }),
    call("team_task_update", { task_id: "task-1", expected_revision: 1, action: "complete" }),
    call("team_task_get", { task_id: "task-1" }),
  ]);
  assert.match(texts[2], /^Error: /);
  assert.equal(JSON.parse(texts[3]).status, "in_progress");
});
