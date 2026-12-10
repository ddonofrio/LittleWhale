// The sessions family on a live small model: asked in plain words, the model looks back at an earlier session of
// the same engine with the session tools unaided. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an
// OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

const AGENT = {
  tools: ["list_session", "list_workspace", "session_search", "session_trace", "session_event_read", "session_event_search", "session_event_trace"],
  prompt: "You are a helpful assistant who can look back at earlier sessions with your session tools.",
};

/** A first session that mentions the word, then a second node of the same engine; resolves with both. */
async function afterEarlierSession(t, live) {
  const h = await liveHarness(t, { agents: [AGENT] }, live);
  const earlier = await h.send("Remember this: the code word is narwhal. Reply with just OK.");
  const node = await h.open();
  t.after(() => node.close());
  return { h, node, earlier: earlier.session };
}

/** The tool calls the second node's lead logged, by name. */
function calledTools(h, node) {
  return h.sessionEvents(node.session).filter((event) => event.type === "tool/call").map((event) => event.data.name);
}

liveTest("a live small model lists the sessions and workspaces it can see", async (t, live) => {
  covers(t, "tool.list_session:live", "tool.list_workspace:live");
  const { h, node, earlier } = await afterEarlierSession(t, live);
  const answer = await node.send({ text: "List the workspaces, then list the sessions, and tell me how many sessions there are." });
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h, node);
  assert.ok(calls.includes("list_session") && calls.includes("list_workspace"), `the model called ${calls.join(", ") || "no tool"}`);
  void earlier;
});

liveTest("a live small model finds an earlier session by a word and traces it", async (t, live) => {
  covers(t, "tool.session_search:live", "tool.session_trace:live");
  const { h, node, earlier } = await afterEarlierSession(t, live);
  const answer = await node.send({ text: "Search earlier sessions for the word narwhal. Then show the trace of the session you found, and tell me its id." });
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h, node);
  assert.ok(calls.includes("session_search") && calls.includes("session_trace"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(answer.text.includes(earlier), answer.text);
});

liveTest("a live small model searches a session's events, reads one in full, and traces it", async (t, live) => {
  covers(t, "tool.session_event_search:live", "tool.session_event_read:live", "tool.session_event_trace:live");
  const { h, node, earlier } = await afterEarlierSession(t, live);
  const answer = await node.send({
    text: `In session ${earlier}, search its events for the word narwhal. Read the first matching event in full with session_event_read, then trace that same event with session_event_trace.`,
  });
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h, node);
  for (const tool of ["session_event_search", "session_event_read", "session_event_trace"]) assert.ok(calls.includes(tool), `the model called ${calls.join(", ") || "no tool"}`);
});
