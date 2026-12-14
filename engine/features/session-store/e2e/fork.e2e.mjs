// Branching a saved session through the public API (`engine.open({ session, fork: true })`), on the scripted model:
// the branch starts with the saved conversation, the saved session's log is left as it was, two branches do not see
// each other, a session another node holds can be branched, a session saved for one folder can be branched for
// another, a turn under way is left out, a branch counts only its own turns and cost and keeps where it came from, a
// branch does not take the saved session's subagents, and the refusals: a session that does not exist, one with no
// completed turn, and `fork` without `session`.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, covers, hang, harness, say, test, toolResults } from "../../../testing/index.mjs";

/** The log file of a session under the engine's home. */
async function logFile(h, session) {
  const sessions = join(h.home, "dsh", "sessions");
  for (const project of await readdir(sessions)) {
    const dirs = await readdir(join(sessions, project));
    if (dirs.includes(session)) return join(sessions, project, session, "session.v4.jsonl.zstd");
  }
  throw new Error(`No log of ${session}.`);
}

/** Wait until the stored log of a session holds an event that matches, as another node writes it. */
async function stored(h, session, match, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await h.engine.session(session).then((read) => read.events.some(match), () => false))) {
    if (Date.now() > deadline) throw new Error(`The log of ${session} did not show the event within ${timeoutMs} ms.`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Whether an event is a user message whose text holds some words. */
const userSaid = (words) => (event) => event.type === "user/message" && JSON.stringify(event.data).includes(words);

/** The text of every message of a request, joined, to look for words in. */
const messagesText = (request) => JSON.stringify(request.body.messages);

/** A harness whose lead answers each message with the next of `answers`. */
const forking = (t, answers, extra = {}) => harness(t, { features: ["session-store"], script: answers.map((text) => say(text)), ...extra });

/** Open a node on a branch of `session`, closed when the test ends. */
async function branch(t, h, session, overrides = {}) {
  const node = await h.open({ session, fork: true, ...overrides });
  t.after(() => node.close());
  return node;
}

test("a node opened on a branch of a saved session sends the saved conversation with its first request", async (t) => {
  covers(t, "session-store#fork-carries-conversation");
  const h = await forking(t, ["Noted: kumquat.", "The word was kumquat."]);
  const saved = (await h.send("Remember the word kumquat.")).session;
  await h.node.close();
  const node = await branch(t, h, saved);
  assert.notEqual(node.session, saved);
  assert.equal(node.forkedFrom, saved);
  const answer = await node.send({ text: "Which word?" });
  assert.equal(answer.session, node.session);
  assert.equal(answer.text, "The word was kumquat.");
  const first = h.requests().at(-1);
  assert.match(messagesText(first), /Remember the word kumquat\./);
  assert.match(messagesText(first), /Noted: kumquat\./);
  assert.match(messagesText(first), /Which word\?/);
  // The branch's own log starts with the saved session's turn and holds the new one after it.
  const { events } = await h.engine.session(node.session);
  const texts = JSON.stringify(events);
  assert.ok(texts.indexOf("Remember the word kumquat.") < texts.indexOf("Which word?"));
});

test("the saved session's stored log is byte for byte the same after a branch of it has worked", async (t) => {
  covers(t, "session-store#fork-leaves-source");
  const h = await forking(t, ["First.", "Branch one.", "Branch two."]);
  const saved = (await h.send("Start.")).session;
  await h.node.close();
  const file = await logFile(h, saved);
  const before = await readFile(file);
  const { events: eventsBefore } = await h.engine.session(saved);
  const node = await branch(t, h, saved);
  await node.send({ text: "Go on in the branch." });
  await node.send({ text: "And again." });
  await node.close();
  assert.deepEqual(await readFile(file), before);
  assert.deepEqual((await h.engine.session(saved)).events, eventsBefore);
});

test("two branches of one saved session do not see each other's turns", async (t) => {
  covers(t, "session-store#forks-independent");
  const h = await forking(t, ["Saved.", "Alpha done.", "Beta done.", "Alpha again."]);
  const saved = (await h.send("The plan.")).session;
  await h.node.close();
  const alpha = await branch(t, h, saved);
  const beta = await branch(t, h, saved);
  assert.notEqual(alpha.session, beta.session);
  await alpha.send({ text: "Review task alpha." });
  await beta.send({ text: "Review task beta." });
  const betaRequest = h.requests().at(-1);
  assert.match(messagesText(betaRequest), /The plan\./);
  assert.doesNotMatch(messagesText(betaRequest), /alpha/i);
  await alpha.send({ text: "Once more." });
  const alphaRequest = h.requests().at(-1);
  assert.match(messagesText(alphaRequest), /Review task alpha\./);
  assert.doesNotMatch(messagesText(alphaRequest), /beta/i);
});

test("a session another node holds open can be branched, and the branch carries its completed turns", async (t) => {
  covers(t, "session-store#fork-held-elsewhere");
  const h = await forking(t, ["Held answer.", "Branch answer.", "Held again."]);
  const saved = (await h.send("Held question.")).session;
  // h.node still holds the saved session.
  const node = await branch(t, h, saved);
  assert.equal(node.forkedFrom, saved);
  await node.send({ text: "From the branch." });
  assert.match(messagesText(h.requests().at(-1)), /Held question\.[\s\S]*Held answer\./);
  assert.equal(h.node.session, saved);
  // The node that holds the saved session goes on as before, and does not see the branch's turn.
  const again = await h.send("Held follow-up.");
  assert.equal(again.text, "Held again.");
  assert.equal(again.session, saved);
  assert.doesNotMatch(messagesText(h.requests().at(-1)), /From the branch\./);
});

test("a session saved for one folder can be branched for another, and the branch is kept under the other", async (t) => {
  covers(t, "session-store#fork-other-folder");
  const h = await forking(t, ["Saved in A.", "Continued in B."]);
  const saved = (await h.send("Work in folder A.")).session;
  await h.node.close();
  const other = await realpath(await mkdtemp(join(tmpdir(), "lw-fork-b-")));
  t.after(() => rm(other, { recursive: true, force: true }));
  const node = await branch(t, h, saved, { environment: { folder: other } });
  const answer = await node.send({ text: "Go on in folder B." });
  assert.equal(answer.text, "Continued in B.");
  // The branch's request carries folder A's turn, and the runtime tells the model that the working directory is B.
  assert.match(messagesText(h.requests().at(-1)), /Work in folder A\./);
  assert.ok(messagesText(h.requests().at(-1)).includes(other));
  assert.deepEqual((await h.engine.sessions({ folder: other })).map((entry) => entry.id), [node.session]);
  assert.ok((await h.engine.sessions({ folder: h.folder })).some((entry) => entry.id === saved));
});

test("branching a session that does not exist fails with SESSION_UNAVAILABLE", async (t) => {
  covers(t, "session-store#fork-missing");
  const h = await forking(t, []);
  const missing = "session-0000000000000000000000000000dead";
  await assert.rejects(h.open({ session: missing, fork: true }), (error) => {
    assert.equal(error.code, "SESSION_UNAVAILABLE");
    assert.match(error.message, /^The session session-0+dead cannot be branched: it does not exist\.$/);
    return true;
  });
});

test("branching a session whose only turn has not ended fails with SESSION_UNAVAILABLE", async (t) => {
  covers(t, "session-store#fork-no-completed-turn");
  const h = await harness(t, { features: ["session-store"], script: [hang()] });
  const saved = h.node.session;
  h.node.send({ text: "A question still being answered." }).catch(() => {});
  await stored(h, saved, (event) => event.type === "turn/start");
  await assert.rejects(branch(t, h, saved), (error) => {
    assert.equal(error.code, "SESSION_UNAVAILABLE");
    assert.equal(error.message, `The session ${saved} cannot be branched: it has no completed turn to branch from.`);
    return true;
  });
});

test("a branch of a session whose node is in a turn leaves that turn out", async (t) => {
  covers(t, "session-store#fork-turn-under-way");
  const h = await harness(t, { features: ["session-store"], script: [say("Finished answer."), hang(), say("Branch answer.")] });
  const saved = (await h.send("Finished question.")).session;
  h.node.send({ text: "Question under way." }).catch(() => {});
  await stored(h, saved, userSaid("Question under way."));
  const node = await branch(t, h, saved);
  await node.send({ text: "From the branch." });
  const first = messagesText(h.requests().at(-1));
  assert.match(first, /Finished question\.[\s\S]*Finished answer\./);
  assert.doesNotMatch(first, /Question under way\./);
});

test("a branch counts only its own turns and cost, and the saved session keeps its own", async (t) => {
  covers(t, "session-store#fork-own-cost");
  const h = await harness(t, {
    features: ["session-store", "cost-accounting"],
    script: [say("Saved.", { usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.25 } }), say("Branched.", { usage: { prompt_tokens: 20, completion_tokens: 3, cost: 0.5 } })],
  });
  const saved = (await h.send("Start.")).session;
  await h.node.close();
  const node = await branch(t, h, saved);
  const entry = async (id) => (await h.engine.sessions({ folder: h.folder })).find((item) => item.id === id);
  const fresh = await entry(node.session);
  assert.deepEqual([fresh.turns, fresh.cost], [0, null]);
  await node.send({ text: "Go on." });
  await node.close();
  const after = await entry(node.session);
  assert.equal(after.turns, 1);
  assert.equal(after.cost.cost, 0.5);
  assert.equal(after.cost.own.requests, 1);
  const source = await entry(saved);
  assert.equal(source.turns, 1);
  assert.equal(source.cost.cost, 0.25);
});

test("a branch's stored session says which session it was branched from, after its node has closed", async (t) => {
  covers(t, "session-store#fork-origin-kept");
  const h = await forking(t, ["Saved.", "First branch.", "Second branch."]);
  const saved = (await h.send("Start.")).session;
  await h.node.close();
  const node = await branch(t, h, saved);
  await node.send({ text: "Go on." });
  await node.close();
  assert.equal((await h.engine.session(node.session)).forkedFrom, saved);
  assert.equal((await h.engine.session(saved)).forkedFrom, null);
  // A branch of a branch names the branch it was made from.
  const deeper = await branch(t, h, node.session);
  await deeper.send({ text: "Deeper." });
  await deeper.close();
  const listed = (await h.engine.sessions({ folder: h.folder })).find((item) => item.id === deeper.session);
  assert.equal(listed.forkedFrom, node.session);
});

test("a branch does not take the saved session's subagents: a task_id of the saved conversation is refused, the saved subagent is left as it was, and the branch launches its own", async (t) => {
  covers(t, "session-store#fork-no-subagents");
  const launch = (extra = {}) => call("subagent", { description: "fix the bug", prompt: "Fix it.", agent: "coder", ...extra });
  const h = await harness(t, {
    features: ["session-store", "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["subagent"] }, { id: "coder", toolDescription: "Fixes bugs." }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 1, stopOthers: false } },
    script: {
      lead: [launch(), say("Done."), launch({ task_id: "coder-1", prompt: "Check it again." }), launch(), say("Done in the branch.")],
      coder: [say("Fixed."), say("Fixed another.")],
    },
  });
  const saved = (await h.send("Get the bug fixed.")).session;
  await h.node.close();
  const [child] = (await h.engine.session(saved)).children;
  const childLog = await readFile(await logFile(h, child));
  const node = await branch(t, h, saved);
  await node.send({ text: "Have it checked, then fix another." });
  const results = toolResults(h.requests().at(-1)).map((result) => result.text);
  assert.match(results.at(-2), /No subagent you launched is named coder-1/);
  // The saved conversation's launches are not the branch's own: with a limit of one, the branch still launches one,
  // under a name the copied conversation does not show.
  assert.match(results.at(-1), /<task id="coder-2" state="completed">[\s\S]*Fixed another\./);
  assert.equal(h.requests("coder").length, 2);
  assert.deepEqual(await readFile(await logFile(h, child)), childLog);
  const children = (await h.engine.session(node.session)).children;
  assert.equal(children.length, 1);
  assert.notEqual(children[0], child);
});

test("fork without a session is refused with INVALID_REQUEST", async (t) => {
  covers(t, "session-store#fork-needs-session");
  const h = await forking(t, []);
  await assert.rejects(h.open({ fork: true }), (error) => error.code === "INVALID_REQUEST" && /fork needs session/.test(error.message));
  await assert.rejects(h.open({ session: h.node.session, fork: "yes" }), (error) => error.code === "INVALID_REQUEST");
  await assert.rejects(h.open({ session: "s".repeat(5000), fork: true }), (error) => error.code === "INVALID_REQUEST" && error.message.length < 300);
});
