// The session-titles feature through the public API, on the scripted model: DeepSeek Harness's first-prompt title
// and its fallback, Kilo Code's deferred title and its rules, and a subagent's title. Title requests go to the
// lead's own model, and the scripted model answers them by a route that matches their system prompt.
import assert from "node:assert/strict";
import { call, covers, fail, harness, lastUserText, say, systemText, test } from "../../../testing/index.mjs";

/** Whether a request is a title request: DeepSeek Harness's or Kilo Code's prompt. */
const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));

/** The title requests the scripted model received. */
const titleRequests = (h) => h.model.requests.filter((request) => request.path === "/v1/chat/completions" && isTitle(request));

/** The `session/title` events of a session (the lead's by default). */
const titles = (h, session) => h.sessionEvents(session).filter((event) => event.type === "session/title").map((event) => event.data);

/** Resolve once the scripted model has received `count` title requests. */
async function titleRequested(h, count, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (titleRequests(h).length < count) {
    if (Date.now() > deadline) throw new Error(`${titleRequests(h).length} title requests, not ${count}, within ${timeoutMs} ms.`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A provider's title event on a session. */
const providerTitle = (session) => (event) => event.session === session && event.event.type === "session/title" && event.event.data.source.kind === "provider";

const titled = (t, sessionTitles, { script, title = say("Fixing the login bug"), ...rest }) =>
  harness(t, { features: ["session-titles"], options: { "session-titles": { sessionTitles } }, routes: [{ match: isTitle, respond: title }], script, ...rest });

test("with first-prompt, the first message brings one title request and a title, and the agent's request does not wait for it", async (t) => {
  covers(t, "session-titles#first-prompt-title", "session-titles.sessionTitles:first-prompt");
  const answered = Promise.withResolvers();
  const h = await titled(t, "first-prompt", { script: [say("Sure.")], title: say("Fixing the login bug", { until: () => answered.promise }) });
  const answer = await h.send("Please fix the login bug in auth.ts today.");
  assert.equal(answer.text, "Sure.");
  answered.resolve();
  await h.seen("session", providerTitle(h.node.session));
  assert.equal(titleRequests(h).length, 1);
  assert.match(lastUserText(titleRequests(h)[0]), /Please fix the login bug/);
  assert.deepEqual(titles(h).at(-1).title, "Fixing the login bug");
});

test("a session is titled at once from the first words of its first message", async (t) => {
  covers(t, "session-titles#fallback-first-words");
  const h = await titled(t, "first-prompt", { script: [say("Sure.")] });
  await h.send("Please fix the login bug in auth.ts today.");
  const [first] = titles(h);
  assert.deepEqual([first.title, first.source.kind], ["Please fix the login bug", "fallback"]);
});

test("with off, a session has no title", async (t) => {
  covers(t, "session-titles.sessionTitles:off");
  const h = await titled(t, "off", { script: [say("Sure.")] });
  await h.send("Please fix the login bug in auth.ts today.");
  assert.deepEqual(titles(h), []);
  assert.equal(titleRequests(h).length, 0);
});

test("with deferred, a one-line first message brings no title request until a second message", async (t) => {
  covers(t, "session-titles#deferred-waits", "session-titles.sessionTitles:deferred");
  const h = await titled(t, "deferred", { script: [say("Hello."), say("On it.")] });
  await h.send("hi");
  await h.send("Fix the failing build.");
  await h.seen("session", providerTitle(h.node.session));
  const requests = titleRequests(h);
  assert.equal(requests.length, 1);
  assert.match(lastUserText(requests[0]), /1\. hi\n2\. Fix the failing build\./);
  assert.equal(titles(h).at(-1).title, "Fixing the login bug");
});

test("a deferred title answered inside a thought is the first line after it", async (t) => {
  covers(t, "session-titles#think-stripped");
  const h = await titled(t, "deferred", { script: [say("On it.")], title: say("<think>\nThe user wants the build fixed.\n</think>\n\nFixing the failing build\nI hope that helps.") });
  await h.send(`Fix the failing build. ${"The compiler stops on the second module with an error about a missing export. ".repeat(3)}`);
  await h.seen("session", providerTitle(h.node.session));
  assert.equal(titles(h).at(-1).title, "Fixing the failing build");
});

test("with deferred, four failed title requests bring no fifth", async (t) => {
  covers(t, "session-titles#four-attempts");
  const h = await titled(t, "deferred", { script: Array.from({ length: 6 }, () => say("Done.")), title: fail(400) });
  for (let turn = 1; turn <= 6; turn += 1) {
    await h.send(`Message ${turn}: keep going with the work.`);
    if (turn >= 2 && turn <= 5) await titleRequested(h, turn - 1);
  }
  // Nothing must come after the fourth: a short pause is the only way to see that.
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(titleRequests(h).length, 4);
  assert.ok(titles(h).every((title) => title.source.kind === "fallback"));
});

test("a subagent's session is titled after its description and its agent", async (t) => {
  covers(t, "session-titles#child-title");
  const h = await harness(t, {
    features: ["session-titles", "agent-definition", "subagents", "agent-messaging"],
    options: { "session-titles": { sessionTitles: "deferred" } },
    agents: [{ tools: ["subagent"] }, { id: "coder", name: "Coder", toolDescription: "Fixes bugs." }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    routes: [{ match: isTitle, respond: say("Title") }],
    script: { lead: [call("subagent", { description: "fix the bug", prompt: "Fix it.", agent: "coder" }), say("Done.")], coder: [say("Fixed.")] },
  });
  await h.send("hi");
  const child = h.eventsOf("agent").find((event) => event.parent === h.node.session)?.session;
  assert.ok(child);
  assert.deepEqual(titles(h, child).map((title) => title.title), ["fix the bug (@Coder subagent)"]);
});
