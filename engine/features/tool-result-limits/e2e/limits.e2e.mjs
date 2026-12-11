// The tool-result-limits feature through the public API, on the scripted model: the size, line, window, and room
// limits and their units, the part kept, the three notices, the saved file inside the environment and the call that
// reads on from it, read's exemption, the hard cap, and DeepSeek Harness's bash with its own cap. The fixture
// family's `make_text` stands in for a tool whose result has no bound of its own. Every test sets every option it
// depends on, so the littlewhale preset's values do not decide it.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { noRoomNote } from "../../tool-result-notes/rules.mjs";
import { DELEGATE_HINT, GAP, HARD_CAP_CHARS, KILO_READ_HINT, READ_TOOL_HINT, bytesOf, zeroRoomStub } from "../rules.mjs";
import { makeText, makeTextFamily } from "./fixture.mjs";

/** Options under which nothing is cut but by the hard cap: each test changes what it is about. */
const NONE = {
  toolResultMaxSize: null,
  toolResultSizeUnit: "chars",
  toolResultMaxLines: null,
  toolResultMaxWindowPercent: 100,
  fitResultToRoom: false,
  truncationKeeps: "head",
  continuationHint: "exactCommand",
};

/** The scripted model's usage that leaves 40 tokens of its 32,000-token window. */
const FULL = { usage: { prompt_tokens: 31950, completion_tokens: 10 } };

/**
 * A harness whose lead has `tools` (make_text by default), with this feature's options over NONE.
 * @param {import("node:test").TestContext} t
 * @param {{ options?: object, tools?: string[], script: unknown[], files?: object, features?: string[], more?: object, models?: object[] }} spec
 */
function lead(t, { options = {}, tools = ["make_text"], script, files, features = [], more = {}, models }) {
  return harness(t, {
    features: ["tool-result-limits", ...features],
    agents: [{ tools, ...(models ? { models } : {}) }],
    families: [makeTextFamily],
    files,
    options: { "tool-result-limits": { ...NONE, ...options }, ...more },
    script,
  });
}

/** The tool messages of one agent's requests after the first: the result of each call in turn. */
const received = (h, agentId) => h.requests(agentId).slice(1).map((request) => toolResults(request).at(-1)?.text ?? null);

/** The scripted lead's model with a window of `contextWindow` tokens. */
const windowed = (contextWindow) => [{ providerId: "scripted", modelId: "lead", contextWindow, maxOutput: 4096 }];

test("a 30,000-token result is cut to its head and tail within 12,500 tokens, and the file holds all of it", async (t) => {
  covers(
    t,
    "tool-result-limits#head-and-tail-within-size",
    "tool-result-limits#model-receives-cut",
    "tool-result-limits.toolResultMaxSize:typical",
    "tool-result-limits.toolResultSizeUnit:tokens",
    "tool-result-limits.truncationKeeps:headAndTail",
    "tool-result-limits.continuationHint:readTool",
    "tool-result-limits.fitResultToRoom:off",
    "tool-result-limits.toolResultMaxLines:unlimited",
    "tool-result-limits.toolResultMaxWindowPercent:max",
  );
  const args = { lines: 3000, width: 39 };
  const h = await lead(t, {
    options: { toolResultMaxSize: 12_500, toolResultSizeUnit: "tokens", truncationKeeps: "headAndTail", continuationHint: "readTool" },
    tools: ["make_text", "read"],
    script: [call("make_text", args), say("Done.")],
  });
  await h.send("Make text.");
  const [text] = received(h);
  const whole = makeText(args);
  assert.ok(text.length <= 12_500 * 4, `${text.length} characters`);
  assert.ok(text.startsWith("line 1."));
  assert.ok(text.includes(GAP));
  const path = /Full formatted result stored at: (\S+)\. /.exec(text)?.[1];
  assert.equal(path, ".littlewhale/tool-output/lead/call_1_0.txt");
  assert.ok(text.endsWith(`${READ_TOOL_HINT})`));
  assert.ok(text.includes("line 3000."), "the tail is kept");
  assert.equal((await h.files())[path], whole);
  assert.equal(h.lastToolResult().text, text, "the log holds what the model read");
});

test("2,500 lines under a 2,000-line limit are the first 2,000 and Kilo Code's notice", async (t) => {
  covers(
    t,
    "tool-result-limits#line-limit-head",
    "tool-result-limits#delegate-needs-subagent",
    "tool-result-limits.toolResultMaxLines:typical",
    "tool-result-limits.truncationKeeps:head",
    "tool-result-limits.continuationHint:delegate",
    "tool-result-limits.toolResultMaxSize:unlimited",
  );
  const h = await lead(t, {
    options: { toolResultMaxLines: 2000, continuationHint: "delegate" },
    tools: ["make_text", "read"],
    script: [call("make_text", { lines: 2500 }), say("Done.")],
  });
  await h.send("Make text.");
  const path = ".littlewhale/tool-output/lead/call_1_0.txt";
  assert.equal(
    received(h)[0],
    `${makeText({ lines: 2000 })}\n\n...500 lines truncated...\n\nThe tool call succeeded but the output was truncated. Full output saved to: ${path}\n${KILO_READ_HINT}`,
  );
});

test("an agent that can launch a subagent is told to delegate the reading", async (t) => {
  covers(t, "tool-result-limits#delegate-needs-subagent");
  const h = await lead(t, {
    options: { toolResultMaxLines: 10, continuationHint: "delegate" },
    tools: ["make_text", "read", "subagent"],
    features: ["agent-definition", "subagents"],
    script: [call("make_text", { lines: 50 }), say("Done.")],
  });
  await h.send("Make text.");
  assert.ok(received(h)[0].endsWith(`\n${DELEGATE_HINT}`), received(h)[0]);
});

test("by tool, a shell result keeps its last lines and another result its first", async (t) => {
  covers(t, "tool-result-limits#tool-default-direction", "tool-result-limits.truncationKeeps:toolDefault", "tool-result-limits.toolResultSizeUnit:chars");
  const h = await lead(t, {
    options: { toolResultMaxSize: 2000, truncationKeeps: "toolDefault" },
    tools: ["bash", "make_text"],
    script: [call("bash", { command: "seq 1 3000", description: "Count to 3000" }), call("make_text", { lines: 3000 }), say("Done.")],
  });
  await h.send("Count.");
  const [shell, other] = received(h).map((text) => text.slice(0, text.indexOf("\n\n... (truncated")));
  assert.ok(shell.endsWith("\n3000") || shell.endsWith("\n3000\n"), shell.slice(-40));
  assert.ok(!shell.startsWith("1\n"));
  assert.ok(other.startsWith("line 1\nline 2\n"));
  assert.ok(!other.includes("line 3000"));
});

test("with an 8,192-token window and 35%, no result is over 11,468 characters", async (t) => {
  covers(t, "tool-result-limits#window-share", "tool-result-limits.toolResultMaxWindowPercent:typical");
  const h = await lead(t, { options: { toolResultMaxWindowPercent: 35 }, models: windowed(8192), script: [call("make_text", { repeat: 40_000 }), say("Done.")] });
  await h.send("Make text.");
  const [text] = received(h);
  assert.ok(text.length <= 11_468 && text.length > 10_000, `${text.length} characters`);
});

test("at 1%, the window share still leaves 2,000 characters", async (t) => {
  covers(t, "tool-result-limits.toolResultMaxWindowPercent:min");
  const h = await lead(t, { options: { toolResultMaxWindowPercent: 1 }, models: windowed(8192), script: [call("make_text", { repeat: 10_000 }), say("Done.")] });
  await h.send("Make text.");
  const [text] = received(h);
  assert.ok(text.length <= 2000 && text.length > 1000, `${text.length} characters`);
});

test("with no room left in the window, a result is the stub and the no-room note", async (t) => {
  covers(t, "tool-result-limits#zero-room-stub", "tool-result-limits.fitResultToRoom:on");
  const args = { lines: 200 };
  const h = await lead(t, { options: { fitResultToRoom: true }, script: [call("make_text", args, FULL), say("Done.")] });
  await h.send("Make text.");
  const spill = { path: ".littlewhale/tool-output/lead/call_1_0.txt", complete: true };
  assert.equal(received(h)[0], `${zeroRoomStub(makeText(args).length, spill)}${noRoomNote("make_text")}`);
  assert.equal((await h.files())[spill.path], makeText(args));
});

/** The read call the last tool message names, as written in an exact-command notice. */
function followNotice(request) {
  const text = toolResults(request).at(-1).text;
  const named = /-- continue with:\n {2}read (\{.*\})\)/.exec(text);
  return named ? call("read", JSON.parse(named[1])) : say(`No call named in: ${text.slice(-200)}`);
}

test("the notice names the read call for the next page, and that call returns it", async (t) => {
  covers(
    t,
    "tool-result-limits#exact-next-page",
    "tool-result-limits#continuation-works",
    "tool-result-limits#spill-readable",
    "tool-result-limits.continuationHint:exactCommand",
  );
  const h = await lead(t, {
    options: { toolResultMaxSize: 2000 },
    tools: ["make_text", "read"],
    features: ["environment"],
    script: [call("make_text", { lines: 300, width: 39 }), followNotice, say("Done.")],
  });
  await h.send("Make text.");
  const [cut, next] = received(h);
  const shown = /showing lines 1-(\d+) of 300/.exec(cut)?.[1];
  assert.ok(shown, cut);
  const k = Number(shown);
  assert.ok(cut.includes(`read {"file_path":".littlewhale/tool-output/lead/call_1_0.txt","offset":${k + 1},"limit":${k}}`));
  assert.equal(h.lastToolResult().error, false);
  assert.match(next, new RegExp(`line ${k + 1}\\.`));
  assert.match(next, new RegExp(`line ${2 * k}\\.`));
  assert.doesNotMatch(next, new RegExp(`line ${2 * k + 1}\\.`));
  assert.doesNotMatch(next, /line 1\.\.\./);
});

test("read is not cut by the size limit, while another tool's result at size 1 is only the notice", async (t) => {
  covers(t, "tool-result-limits#read-exempt", "tool-result-limits.toolResultMaxSize:min");
  const file = makeText({ lines: 300 });
  const h = await lead(t, {
    options: { toolResultMaxSize: 1, toolResultMaxLines: 1 },
    tools: ["read", "make_text"],
    files: { "big.txt": file },
    script: [call("read", { file_path: "big.txt" }), call("make_text", { lines: 10 }), say("Done.")],
  });
  await h.send("Read.");
  const [read, made] = received(h);
  assert.match(read, /line 300/);
  assert.doesNotMatch(read, /truncated/);
  assert.ok(made.startsWith("\n\n... (truncated to 0 chars for the model;") || made.startsWith("... (truncated to 0 chars for the model;"), made);
});

test("a 300,000-character result is cut to 256,000 characters with no size limit", async (t) => {
  covers(t, "tool-result-limits#hard-cap");
  const h = await lead(t, { script: [call("make_text", { repeat: 300_000 }), say("Done.")] });
  await h.send("Make text.");
  const [text] = received(h);
  assert.ok(text.length <= HARD_CAP_CHARS && text.length > 250_000, `${text.length} characters`);
});

test("a result under the largest limits reaches the model exactly as the tool rendered it", async (t) => {
  covers(t, "tool-result-limits#under-limits-unchanged", "tool-result-limits.toolResultMaxSize:max", "tool-result-limits.toolResultMaxLines:max");
  const args = { lines: 50, width: 30 };
  const h = await lead(t, { options: { toolResultMaxSize: 100_000_000, toolResultSizeUnit: "tokens", toolResultMaxLines: 1_000_000 }, script: [call("make_text", args), say("Done.")] });
  await h.send("Make text.");
  assert.equal(received(h)[0], makeText(args));
  assert.deepEqual(Object.keys(await h.files()).filter((path) => path.startsWith(".littlewhale/tool-output")), []);
});

test("a byte limit counts the UTF-8 bytes of the result and its notice", async (t) => {
  covers(t, "tool-result-limits.toolResultSizeUnit:bytes");
  const h = await lead(t, { options: { toolResultMaxSize: 1000, toolResultSizeUnit: "bytes" }, script: [call("make_text", { char: "é", repeat: 2000 }), say("Done.")] });
  await h.send("Make text.");
  const [text] = received(h);
  assert.ok(bytesOf(text) <= 1000 && text.length < 1000, `${bytesOf(text)} bytes`);
  assert.ok(text.startsWith("éé"));
});

test("keeping the tail keeps the last lines", async (t) => {
  covers(t, "tool-result-limits.truncationKeeps:tail");
  const h = await lead(t, { options: { toolResultMaxSize: 1000, truncationKeeps: "tail" }, script: [call("make_text", { lines: 500 }), say("Done.")] });
  await h.send("Make text.");
  const [text] = received(h);
  assert.ok(text.slice(0, text.indexOf("\n\n... (truncated")).endsWith("\nline 500"));
  assert.match(text, /showing lines \d+-500 of 500/);
});

test("a one-line limit keeps the first line", async (t) => {
  covers(t, "tool-result-limits.toolResultMaxLines:min");
  const h = await lead(t, { options: { toolResultMaxLines: 1 }, script: [call("make_text", { lines: 10 }), say("Done.")] });
  await h.send("Make text.");
  assert.ok(received(h)[0].startsWith("line 1\n\n... (truncated to 6 chars for the model; showing lines 1-1 of 10,"), received(h)[0]);
});

/** The relocated full-output file bash's first call names, read with `read`. */
function readShellSpill(request) {
  const text = toolResults(request).at(-1).text;
  const path = /\[output truncated; full output: ([^\]]+)\]/.exec(text)?.[1];
  return path ? call("read", { file_path: path, limit: 3 }) : say("No path.");
}

test("bash's own full-output file is moved inside the environment, and read opens it", async (t) => {
  covers(t, "tool-result-limits#shell-spill-inside", "tool-result-limits#spill-readable");
  const h = await lead(t, {
    options: { toolResultMaxSize: 4000, toolResultSizeUnit: "tokens", truncationKeeps: "headAndTail" },
    tools: ["bash", "read"],
    features: ["environment"],
    script: [call("bash", { command: "seq 1 200000", description: "Count to 200000" }), readShellSpill, say("Done.")],
  });
  await h.send("Count.");
  const [shell, read] = received(h);
  const path = ".littlewhale/tool-output/lead/call_1_0-stream-1.txt";
  assert.ok(shell.includes(`[output truncated; full output: ${path}]`), shell.slice(-600));
  assert.ok((await h.files())[path].startsWith("1\n2\n3\n"));
  assert.equal(h.lastToolResult().error, false);
  assert.match(read, /\b2\b/);
});

test("under user-message placement the cut stays in the result and the notice is a user message", async (t) => {
  covers(t, "tool-result-limits.continuationHint:exactCommand");
  const h = await lead(t, {
    options: { toolResultMaxSize: 500 },
    tools: ["make_text", "read"],
    features: ["nudges"],
    more: { nudges: { actNudge: false, toolErrorNudge: false, noticePlacement: "user-message" } },
    script: [call("make_text", { lines: 200 }), say("Done.")],
  });
  await h.send("Make text.");
  const messages = h.requests()[1].body.messages;
  const tool = messages.findLast((item) => item.role === "tool");
  const user = messages.at(-1);
  assert.ok(tool.content.startsWith("line 1\n") && !tool.content.includes("truncated"));
  assert.equal(user.role, "user");
  assert.match(user.content.map((part) => part.text).join(""), /^\.\.\. \(truncated to \d+ chars for the model; showing lines 1-\d+ of 200/);
});

test("two agents of one harness cut their results each by its own limits", async (t) => {
  covers(
    t,
    "tool-result-limits.toolResultMaxSize:per-agent",
    "tool-result-limits.toolResultSizeUnit:per-agent",
    "tool-result-limits.toolResultMaxLines:per-agent",
    "tool-result-limits.toolResultMaxWindowPercent:per-agent",
    "tool-result-limits.fitResultToRoom:per-agent",
    "tool-result-limits.truncationKeeps:per-agent",
    "tool-result-limits.continuationHint:per-agent",
  );
  const args = { lines: 50, width: 20 };
  const h = await harness(t, {
    agents: [{ tools: ["make_text"] }, { id: "helper", tools: ["make_text"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "helper", startOnLaunch: true }] },
    features: ["agent-definition", "tool-result-limits"],
    families: [makeTextFamily],
    options: { "agent-definition": { startAgents: "all-marked" }, "tool-result-limits": { ...NONE, toolResultMaxSize: 500, toolResultMaxLines: 100 } },
    agentOptions: {
      helper: {
        "tool-result-limits": {
          toolResultMaxSize: 1000,
          toolResultSizeUnit: "bytes",
          toolResultMaxLines: 5,
          toolResultMaxWindowPercent: 1,
          fitResultToRoom: true,
          truncationKeeps: "tail",
          continuationHint: "delegate",
        },
      },
    },
    script: { lead: [call("make_text", args, FULL), say("Done.")], helper: [call("make_text", args, FULL), call("make_text", args), say("Done.")] },
  });
  await h.send("Make text.");
  await h.requested(3, "helper");
  const [leadText] = received(h, "lead");
  const [helperStub, helperText] = received(h, "helper");
  assert.ok(leadText.startsWith("line 1.") && leadText.includes("... (truncated to"), "the lead keeps the head under 500 characters, with room ignored");
  assert.ok(leadText.length <= 500);
  assert.match(helperStub, /^\(output omitted: \d+ chars, no context room left/, "the helper fits its result to the room");
  const tail = makeText(args).split("\n").slice(-5).join("\n");
  assert.ok(helperText.startsWith(`${tail}\n\n...45 lines truncated...`), helperText);
});
