// The session-store feature and the engine's session calls through the public API, on the scripted model:
// continuing a session after its runtime was killed, a session held by another node, the retention sweep, listing,
// reading and removing sessions, importing a Claude Code transcript, and searching past sessions.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, realpath, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

const DAY_MS = 86_400_000;

/** The log file of a session under the engine's home. */
async function logFile(h, session) {
  const sessions = join(h.home, "dsh", "sessions");
  for (const project of await readdir(sessions)) {
    const dirs = await readdir(join(sessions, project));
    if (dirs.includes(session)) return join(sessions, project, session, "session.v4.jsonl.zstd");
  }
  throw new Error(`No log of ${session}.`);
}

/** Make a session look idle for `days` days. */
async function age(h, session, days) {
  const when = new Date(Date.now() - days * DAY_MS);
  await utimes(await logFile(h, session), when, when);
}

/** A folder outside the harness's environment, removed when the test ends. */
async function otherFolder(t) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "lw-other-")));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

/** Open a node of the harness, send it one message, close it, and give its session. */
async function oneSession(h, text = "Hello.", overrides = {}) {
  const node = await h.open(overrides);
  const answer = await node.send({ text });
  await node.close();
  return answer.session;
}

/** A harness whose lead answers every message with "Done." and whose session-store options are `options`. */
const store = (t, options = {}, extra = {}) =>
  harness(t, { features: ["session-store"], options: { "session-store": options }, routes: [{ match: () => true, respond: say("Done.") }], script: [], ...extra });

/** The ids of the sessions the engine lists, of a folder. */
const listed = async (h, folder = h.folder) => (await h.engine.sessions({ folder })).map((entry) => entry.id).sort();

test("a node whose runtime is killed after a tool result is continued with every committed event, in order", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "session-store#resume-after-kill");
  const released = Promise.withResolvers();
  t.after(() => released.resolve());
  let h;
  const kill = () => {
    const patch = join("nodes", h.node.id, "patch.cordis.yml");
    const line = execFileSync("ps", ["-axo", "pid=,command="]).toString().split("\n").find((item) => item.includes(patch));
    process.kill(Number(line.trim().split(/\s+/)[0]), "SIGKILL");
    return released.promise;
  };
  h = await harness(t, {
    features: ["session-store"],
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "hello" },
    script: [call("read", { file_path: "a.txt" }), say("Never sent.", { until: kill }), say("Continued.")],
  });
  const session = h.node.session;
  const cut = await h.send("Read a.txt.");
  assert.equal(cut.error, true);
  const node = await h.open({ session });
  t.after(() => node.close());
  const answer = await node.send({ text: "Go on." });
  assert.equal(answer.text, "Continued.");
  const { events } = await h.engine.session(session);
  assert.deepEqual(events.map((event) => event.seq), events.map((_, index) => index));
  const types = events.map((event) => event.type);
  const result = types.indexOf("tool/result");
  assert.ok(types.indexOf("tool/call") < result && result >= 0);
  // The cut turn is closed on resume, after the committed result, and the next turn follows.
  const closed = events.findIndex((event) => event.type === "turn/end" && event.data.reason.kind === "interrupted");
  assert.ok(closed > result);
  assert.ok(types.lastIndexOf("turn/start") > closed);
});

test("a session another node holds open cannot be continued", async (t) => {
  covers(t, "session-store#owned-elsewhere");
  const h = await store(t);
  await h.send("Hello.");
  await assert.rejects(h.open({ session: h.node.session }), (error) => error.code === "SESSION_UNAVAILABLE");
});

test("with retentionDays 30, opening a node deletes the folder's sessions idle for more than 30 days, and no other", async (t) => {
  covers(t, "session-store#retention-sweep", "session-store.retentionDays:typical");
  const h = await store(t, { retentionDays: 30 });
  const elsewhere = await otherFolder(t);
  const old = await oneSession(h);
  const recent = await oneSession(h);
  const away = await oneSession(h, "Hello.", { environment: { folder: elsewhere } });
  await age(h, old, 31);
  await age(h, recent, 29);
  await age(h, away, 31);
  await oneSession(h);
  const left = await listed(h);
  assert.ok(!left.includes(old));
  assert.ok(left.includes(recent));
  assert.deepEqual(await listed(h, elsewhere), [away]);
});

test("with retentionDays 1, a session idle two days goes and one idle twelve hours stays", async (t) => {
  covers(t, "session-store.retentionDays:min");
  const h = await store(t, { retentionDays: 1 });
  const old = await oneSession(h);
  const recent = await oneSession(h);
  await age(h, old, 2);
  await age(h, recent, 0.5);
  await oneSession(h);
  const left = await listed(h);
  assert.ok(!left.includes(old));
  assert.ok(left.includes(recent));
});

test("with retentionDays 3650, a session idle forty days stays", async (t) => {
  covers(t, "session-store.retentionDays:max");
  const h = await store(t, { retentionDays: 3650 });
  const old = await oneSession(h);
  await age(h, old, 40);
  await oneSession(h);
  assert.ok((await listed(h)).includes(old));
});

test("with no retention, no session is deleted however long it was idle", async (t) => {
  covers(t, "session-store.retentionDays:unlimited");
  const h = await store(t, { retentionDays: null });
  const old = await oneSession(h);
  await age(h, old, 4000);
  await oneSession(h);
  assert.ok((await listed(h)).includes(old));
});

test("engine.sessions lists a folder's sessions with their title, parent, and cost, and engine.session reads one", async (t) => {
  covers(t, "session-store#list-and-read");
  const h = await harness(t, {
    features: ["session-store", "session-titles", "cost-accounting"],
    options: { "session-titles": { sessionTitles: "deferred" } },
    script: [say("Done.", { usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.25 } })],
  });
  const answer = await h.send("Plan the garden party.");
  await h.node.close();
  const [entry] = await h.engine.sessions({ folder: h.folder });
  assert.deepEqual([entry.id, entry.parent, entry.subagent, entry.title, entry.turns, entry.open], [answer.session, null, false, "Plan the garden party.", 1, false]);
  assert.equal(entry.cost.cost, 0.25);
  assert.equal(entry.folder, await realpath(h.folder));
  const read = await h.engine.session(answer.session);
  assert.ok(read.events.some((event) => event.type === "user/message" && JSON.stringify(event.data).includes("garden party")));
  assert.deepEqual(read.children, []);
  await assert.rejects(h.engine.session("session-none"), (error) => error.code === "SESSION_UNAVAILABLE");
});

test("engine.removeSession deletes a session with its subagents' sessions, and refuses one open in the engine", async (t) => {
  covers(t, "session-store#remove-tree");
  const h = await harness(t, {
    features: ["session-store", "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["subagent"] }, { id: "coder", toolDescription: "Fixes bugs." }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    script: { lead: [call("subagent", { description: "fix the bug", prompt: "Fix it.", agent: "coder" }), say("Done.")], coder: [say("Fixed.")] },
  });
  const answer = await h.send("Get the bug fixed.");
  await assert.rejects(h.engine.removeSession(answer.session), (error) => error.code === "SESSION_UNAVAILABLE");
  const { children } = await h.engine.session(answer.session);
  assert.equal(children.length, 1);
  await h.node.close();
  const { removed } = await h.engine.removeSession(answer.session);
  assert.deepEqual(removed, [answer.session, children[0]]);
  assert.deepEqual(await listed(h), []);
});

test("a continued session keeps its subagents: a task_id finds the same one, and earlier launches count", async (t) => {
  covers(t, "session-store#resume-keeps-launches");
  const launch = (extra = {}) => call("subagent", { description: "fix the bug", prompt: "Fix it.", agent: "coder", ...extra });
  const h = await harness(t, {
    features: ["session-store", "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["subagent"] }, { id: "coder", toolDescription: "Fixes bugs." }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 2, stopOthers: false } },
    script: {
      lead: [launch(), say("Done."), launch({ task_id: "coder-1", prompt: "Check it again." }), launch(), launch(), say("Done again.")],
      coder: [say("Fixed."), say("Checked again."), say("Fixed too.")],
    },
  });
  const first = await h.send("Get the bug fixed.");
  await h.node.close();
  const node = await h.open({ session: first.session });
  t.after(() => node.close());
  await node.send({ text: "Have it checked, then fix two more." });
  const results = toolResults(h.requests().at(-1)).map((result) => result.text);
  assert.match(results.at(-3), /<task id="coder-1" state="completed">[\s\S]*Checked again\./);
  assert.match(results.at(-2), /<task id="coder-2" state="completed">[\s\S]*Fixed too\./);
  assert.match(results.at(-1), /This swarm has launched its 2 subagents; it launches no more\./);
});

/** A Claude Code transcript: a question, a read of notes.txt with its result, the answer, and thanks. */
const TRANSCRIPT = [
  { type: "user", version: "2.1.3", message: { role: "user", content: "What is in notes.txt?" } },
  { type: "assistant", version: "2.1.3", message: { role: "assistant", model: "claude-sonnet-4", content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: "notes.txt" } }] } },
  { type: "user", version: "2.1.3", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "buy milk" }] } },
  { type: "assistant", version: "2.1.3", message: { role: "assistant", content: [{ type: "text", text: "It says: buy milk." }] } },
  { type: "user", version: "2.1.3", message: { role: "user", content: "Thanks." } },
].map((line) => JSON.stringify(line)).join("\n");

test("importing a Claude Code transcript makes a session whose messages are the transcript's turns", async (t) => {
  covers(t, "session-store#import-claude", "session-store.transcriptImport:on");
  const h = await store(t, { transcriptImport: true }, { routes: [], script: [say("You are welcome.")] });
  const imported = await h.engine.importSession({ ...h.request(), transcript: TRANSCRIPT });
  assert.deepEqual([imported.format, imported.messages, imported.dropped], ["claude", 4, []]);
  const node = await h.open({ session: imported.session });
  t.after(() => node.close());
  await node.send({ text: "Anything else?" });
  const sent = h.requests().at(-1).body.messages.filter((message) => message.role !== "system");
  // The transcript's turns come first, in order; the runtime adds its own reminders after them.
  assert.deepEqual(sent.slice(0, 5).map((message) => message.role), ["user", "assistant", "tool", "assistant", "user"]);
  const text = (message) => (typeof message.content === "string" ? message.content : message.content.map((part) => part.text ?? "").join(""));
  assert.equal(text(sent[0]), "What is in notes.txt?");
  assert.equal(sent[1].tool_calls[0].function.name, "Read");
  assert.equal(text(sent[2]), "buy milk");
  assert.equal(text(sent[3]), "It says: buy milk.");
  assert.equal(text(sent[4]), "Thanks.");
  assert.ok(sent.slice(5).some((message) => message.role === "user" && /Anything else\?/.test(text(message))));
});

test("without transcriptImport, importing a transcript is refused", async (t) => {
  covers(t, "session-store.transcriptImport:off");
  const h = await store(t, { transcriptImport: false });
  await assert.rejects(h.engine.importSession({ ...h.request(), transcript: TRANSCRIPT }), (error) => error.code === "INVALID_REQUEST" && /transcriptImport/.test(error.message));
});

/** A first node of a folder speaks of zebrafish, a node of another folder too; then a node of the first folder searches. */
async function search(t, sessionSearch) {
  const h = await harness(t, {
    features: ["session-store"],
    agents: [{ tools: ["session_search"] }],
    options: { "session-store": { sessionSearch } },
    script: [say("Noted."), say("Noted."), call("session_search", { query: "zebrafish" }), say("Done.")],
  });
  const elsewhere = await otherFolder(t);
  const here = await oneSession(h, "Remember the zebrafish.");
  const away = await oneSession(h, "Remember the zebrafish too.", { environment: { folder: elsewhere } });
  await oneSession(h, "Look back.");
  return { here, away, text: toolResults(h.requests().at(-1)).at(-1)?.text ?? "" };
}

test("with sessionSearch on, session_search finds a word from an earlier session of the folder, and none of another", async (t) => {
  covers(t, "session-store#search-same-folder", "session-store.sessionSearch:on");
  const { here, away, text } = await search(t, true);
  assert.match(text, new RegExp(`Session ${here}`));
  assert.doesNotMatch(text, new RegExp(away));
});

test("with sessionSearch off, session_search answers that search is off", async (t) => {
  covers(t, "session-store.sessionSearch:off");
  const { here, text } = await search(t, false);
  assert.doesNotMatch(text, new RegExp(here));
  assert.match(text, /search/i);
});
