// The tool-argument-elision feature through the public API: a completed write sent with its receipt while the log
// keeps the arguments, a refused call's receipt, paths and small arguments kept, the same receipt in every request,
// a copied receipt refused, receipts only under pressure, and the option off and per agent.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { CORE, contextOptions, recordsOf, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";
import { COMPLETED_PHRASE, REFUSED_PHRASE } from "../rules.mjs";

/** The features this file's harnesses mount: receipts start when compaction's triggers call them. */
const FEATURES = [...CORE, "rolling-drop", "tool-argument-elision"];

const options = (elideToolArguments = true, own = {}, features = FEATURES) =>
  contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" }, "tool-argument-elision": { elideToolArguments }, ...own }, features);

/** The wire arguments of every tool call in a request, by call order. */
const wireArguments = (request) => request.body.messages.flatMap((message) => (message.tool_calls ?? []).map((item) => item.function.arguments));

/** The arguments of each call in the lead's session log, by call order. */
const loggedArguments = (h) =>
  h.sessionEvents(h.node.session).filter((event) => event.type === "assistant/message").flatMap((event) => event.data.message.content.filter((block) => block.type === "tool-call").map((block) => block.arguments));

const content = (letter, chars = 5000) => letter.repeat(chars);
const writes = (...files) => files.map(([file, text]) => call("write", { file_path: file, content: text }));

/** A lead with a 4000-token window that writes three 5000-character files in one turn, then answers twice. */
async function threeWrites(t, { elide = true, own = {}, features = FEATURES, agentOptions, extra = [], preset } = {}) {
  return harness(t, {
    features,
    ...(preset ? { preset } : {}),
    agents: [smallAgent({ tools: ["write"], contextWindow: 4000 })],
    options: options(elide, own, features),
    ...(agentOptions ? { agentOptions } : {}),
    script: [...extra, ...writes(["a.md", content("a")], ["b.md", content("b")], ["c.md", content("c")]), say("Written."), say("Still here.")],
  });
}

test("once the prompt is over the threshold, a completed write is sent with a receipt naming its path, and the log keeps its arguments", async (t) => {
  covers(t, "tool-argument-elision#write-receipt", "tool-argument-elision#under-pressure", "tool-argument-elision.elideToolArguments:on", "tool-argument-elision#paths-and-small-kept");
  const h = await threeWrites(t);
  await h.send("Write a, b, and c.");
  const [record] = recordsOf(h, "tool-argument-elision");
  assert.equal(record.kind, "elided");
  assert.equal(record.calls.length, 3);
  const last = wireArguments(h.requests().at(-1));
  assert.deepEqual(JSON.parse(last[0]), { file_path: "a.md", content: `<5000 chars ${COMPLETED_PHRASE.replace("{where}", " to a.md")}>` });
  // Before the threshold the arguments went whole.
  assert.equal(JSON.parse(wireArguments(h.requests()[2])[0]).content, content("a"));
  assert.deepEqual(loggedArguments(h).map((args) => JSON.parse(args).content.length), [5000, 5000, 5000]);
  // The receipts made room: no turn was dropped.
  assert.equal(recordsOf(h, "compaction-strategy").length, 0);
  assert.deepEqual(Object.keys(await h.files()).sort(), ["a.md", "b.md", "c.md"]);
});

test("a call's receipt is the same in every later request", async (t) => {
  covers(t, "tool-argument-elision#byte-stable");
  const h = await threeWrites(t);
  await h.send("Write a, b, and c.");
  await h.send("Anything else?");
  const [after, later] = h.requests().slice(-2).map(wireArguments);
  assert.deepEqual(later, after);
  assert.match(later[0], /chars of arguments you sent/);
});

test("a refused call gets the refused receipt, and small arguments are sent whole", async (t) => {
  covers(t, "tool-argument-elision#refused-receipt", "tool-argument-elision#paths-and-small-kept");
  const features = [...FEATURES, "environment"];
  const extra = writes(["/outside/x.md", content("r", 400)], ["small.md", content("s", 800)]);
  const h = await threeWrites(t, { features, extra, own: { environment: { outside: "refuse" } } });
  await h.send("Write them all.");
  const [refused, small] = wireArguments(h.requests().at(-1));
  assert.deepEqual(JSON.parse(refused), { file_path: "/outside/x.md", content: `<400 chars ${REFUSED_PHRASE}>` });
  assert.equal(JSON.parse(small).content, content("s", 800));
});

test("a new call that copies a receipt into its arguments is refused and does not run", async (t) => {
  covers(t, "tool-argument-elision#receipt-refused");
  const receipt = `<5000 chars ${COMPLETED_PHRASE.replace("{where}", " to a.md")}>`;
  const features = ["token-budget", "tool-argument-elision"];
  const h = await harness(t, {
    features,
    agents: [{ tools: ["write"] }],
    options: options(true, {}, features),
    script: [call("write", { file_path: "a.md", content: receipt }), say("Refused.")],
  });
  await h.send("Write a.md again.");
  const [result] = toolResults(h.requests().at(-1));
  assert.equal(result.text, "Error: write 'content' is a placeholder that stood in for earlier arguments to save room, not content, so nothing ran. Write the actual content out in full.");
  assert.deepEqual(await h.files(), {});
});

test("with the option off, the arguments go whole and the turns are dropped instead", async (t) => {
  covers(t, "tool-argument-elision.elideToolArguments:off", "preset:kilo");
  const h = await threeWrites(t, { elide: false });
  await h.send("Write a, b, and c.");
  assert.equal(recordsOf(h, "tool-argument-elision").length, 0);
  assert.ok(wireArguments(h.requests().at(-1)).every((args) => !/chars of arguments you sent/.test(args)));
});

test("an agent's own option overrides the harness's", async (t) => {
  covers(t, "tool-argument-elision.elideToolArguments:per-agent");
  const h = await threeWrites(t, { elide: false, agentOptions: { lead: { "tool-argument-elision": { elideToolArguments: true } } } });
  await h.send("Write a, b, and c.");
  assert.equal(recordsOf(h, "tool-argument-elision").length, 1);
});
