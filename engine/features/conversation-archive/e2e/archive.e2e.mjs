// The conversation-archive feature through the public API, on the scripted model: the conversation search given
// in the request that follows the first compaction, whatever compacted, and in no other, a dropped turn found by its identifier, the recall block and how it shrinks, thin messages,
// what a recall never holds, the transcript, the archive off, and each option's classes.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, overflow, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { SCRIPTED } from "../../../testing/harness.mjs";
import { agentRequests, CORE, contextOptions, isSummaryCall, long, messagesOf, recordsOf, smallAgent, userTexts, wireText } from "../../compaction-strategy/e2e/helpers.mjs";
import { NO_ROOM, NOTHING_REMOVED } from "../../../tools/knowledge/texts.mjs";
import { RECALL_OPEN } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = [...CORE, "checkpoint-reset", "rolling-drop", "conversation-archive"];

/** Options: a checkpoint strategy, and the archive's options over its preset. */
const options = (archive = {}, strategy = "checkpoint") => contextOptions({ "compaction-strategy": { compactionStrategy: strategy }, "conversation-archive": { conversationArchive: "searchable", autoRecall: true, transcriptFile: false, ...archive } }, FEATURES);

/** The archive's records of a harness's lead. */
const recalls = (h) => recordsOf(h, "conversation-archive").filter((record) => record.kind === "recall");

/** The compactions that changed the lead's context. */
const compactions = (h) => recordsOf(h, "compaction-strategy").filter((record) => record.changed);

/** The newest user message of the lead's last request, the runtime's reminder of the working folder left out. */
const newestUser = (h) => userTexts(agentRequests(h).at(-1)).filter((text) => !text.startsWith("<system-reminder>")).at(-1);

/** A harness whose lead has earlier turns with facts, then is compacted by the compact command while idle. */
async function compacted(t, { facts, archive = {}, agent = {}, script = [], features = FEATURES, strategy = "checkpoint" }) {
  const h = await harness(t, {
    features,
    agents: [smallAgent({ contextWindow: 8000, ...agent })],
    options: options(archive, strategy),
    script: [...facts.map((_, index) => say(`Noted ${index + 1}.`)), ...script],
  });
  for (const fact of facts) await h.send(fact);
  const done = await h.node.command("compact", { session: h.node.session });
  assert.equal(done.compacted, true);
  return h;
}

/** How a session's log says its offered tools changed: each `request/header` for a change, and the tools added or removed. */
const toolChanges = (h, session = h.node.session) =>
  h.sessionEvents(session).flatMap((event) => {
    if (event.type === "request/header" && event.data.reason === "change") return ["header"];
    if (event.type !== "developer/message") return [];
    return event.data.message.content.filter((block) => ["tool-addition", "tool-removal"].includes(block.type)).map((block) => `${block.type} ${block.toolName}`);
  });

/** What `toolChanges` holds when knowledge_search came once and nothing else changed. */
const CAME_ONCE = ["header", "tool-addition knowledge_search"];

/** Whether a request offers the search of the conversation. */
const searches = (request) => toolNames(request).includes("knowledge_search");

/**
 * Check that requests have no search before the first one sent after a compaction, that one and every later one have
 * it, and that nothing else of their tools differs.
 * @param {object[]} requests  an agent's requests in order
 * @param {(request: object) => boolean} compacted  whether a request was sent after a compaction, as its messages show
 */
function comesWithCompaction(requests, compacted) {
  const at = requests.findIndex(compacted);
  assert.ok(at > 0 && at < requests.length - 1, `the first request after a compaction is ${at} of ${requests.length}`);
  assert.deepEqual(requests.map(searches), requests.map((_, index) => index >= at));
  for (const request of requests.slice(0, at)) assert.deepEqual(request.body.tools, requests[0].body.tools);
  for (const request of requests.slice(at)) assert.deepEqual(request.body.tools, requests[at].body.tools);
  assert.deepEqual(requests[at].body.tools.filter((tool) => tool.function.name !== "knowledge_search"), requests[0].body.tools ?? []);
}

/** Whether a request carries a rolling drop's notice. */
const dropped = (request) => userTexts(request).some((text) => /dropped to free context/.test(text));

/** Whether a request lost the first of the files `heavy` writes: a checkpoint reset dropped it from the turn in progress. */
const lostFirst = (request) => messagesOf(request).some((message) => message.role === "tool") && !JSON.stringify(request.body.messages).includes('0.txt\\"');

/** A call that fills a fifth of a window of 8000 tokens. */
const heavy = (index) => call("write", { file_path: `${index}.txt`, content: "y ".repeat(3000) });

test("an agent that does not list knowledge_search has it from the request after its first compaction, and finds a dropped turn by its identifier", async (t) => {
  covers(t, "conversation-archive#tool-with-compaction", "conversation-archive#finds-dropped-turn", "tool.knowledge_search:conversation", "conversation-archive.conversationArchive:searchable", "conversation-archive.autoRecall:off");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 8000 })],
    options: options({ autoRecall: false }),
    script: [say("Noted the code."), say("Noted the colour."), call("knowledge_search", { query: "What was the vault code QX_7719 for?", scope: "conversation" }), say("It opens the vault."), say("Compacted again.")],
  });
  await h.send("The vault code is QX_7719 and it opens the north door.");
  await h.send("My favourite colour is teal.");
  await h.node.command("compact", { session: h.node.session });
  await h.send("What was the vault code for?");
  const result = h.lastToolResult();
  assert.equal(result.error, false);
  assert.match(result.text, /<chunk id="1" source="earlier turn \(user \+ assistant\)" turn="2">\nuser: The vault code is QX_7719 and it opens the north door\.\nassistant: Noted the code\.\n<\/chunk>/);
  await h.node.command("compact", { session: h.node.session });
  await h.send("Something new.");
  const requests = agentRequests(h);
  assert.deepEqual(requests.map(toolNames), [[], [], ["knowledge_search"], ["knowledge_search"], ["knowledge_search"]]);
  const [{ function: tool }] = requests[2].body.tools;
  assert.match(tool.description, /With scope "conversation"/);
  assert.doesNotMatch(JSON.stringify(tool), /files/, "nothing it cannot search");
  assert.equal(compactions(h).length, 2);
  assert.deepEqual(toolChanges(h), CAME_ONCE);
});

test("a compaction in the middle of a turn brings the search in the request that follows it, and no later one changes the tools", async (t) => {
  covers(t, "conversation-archive#tool-with-compaction");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 8000, tools: ["write"] })],
    options: options({ autoRecall: false }),
    script: [...Array.from({ length: 5 }, (_, index) => heavy(index)), call("knowledge_search", { query: "0.txt", scope: "conversation" }), ...Array.from({ length: 4 }, (_, index) => heavy(index + 5)), say("Written.")],
  });
  await h.send("Write the files.");
  assert.ok(compactions(h).length >= 2, `${compactions(h).length} compactions`);
  comesWithCompaction(agentRequests(h), lostFirst);
  assert.deepEqual(toolChanges(h), CAME_ONCE);
  const [search] = h.sessionEvents().filter((event) => event.type === "tool/result" && /<chunk /.test(JSON.stringify(event.data.message.content)));
  assert.match(JSON.stringify(search.data.message.content), /0\.txt/);
});

test("a summary brings the search in the request that follows it", async (t) => {
  covers(t, "conversation-archive#tool-with-compaction");
  const features = [...CORE, "summary-compaction", "verbatim-tail", "conversation-archive"];
  const h = await harness(t, {
    features,
    agents: [smallAgent()],
    options: contextOptions({ "compaction-strategy": { compactionStrategy: "summary" }, "conversation-archive": { conversationArchive: "searchable", autoRecall: false, transcriptFile: false } }, features),
    routes: [{ match: isSummaryCall, respond: say("## Goal\nKeep going.") }],
    script: ["a", "b", "c", "d", "e", "f"].map((word) => say(`Done ${word}.`)),
  });
  for (const word of ["a", "b", "c", "d", "e", "f"]) await h.send(long(word));
  comesWithCompaction(agentRequests(h), (request) => /Keep going\./.test(JSON.stringify(request.body.messages)));
  assert.deepEqual(toolChanges(h), CAME_ONCE);
});

test("a compaction inside a step, after the provider refused its prompt, brings the search in the request sent again, which can call it", async (t) => {
  covers(t, "conversation-archive#tool-within-step");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 8000, tools: ["write"] })],
    options: { ...options({ autoRecall: false }, "rolling"), "rolling-drop": { headroomPercent: 25, dropNotice: true } },
    script: [say("Noted."), say("Noted again."), overflow(), call("knowledge_search", { query: "HERON_8", scope: "conversation" }), say("Found.")],
  });
  await h.send(long("HERON_8", 1200));
  await h.send(long("second", 1200));
  await h.send("What was HERON_8?");
  assert.deepEqual(agentRequests(h).map(searches), [false, false, false, true, true]);
  comesWithCompaction(agentRequests(h), dropped);
  assert.deepEqual(toolChanges(h), CAME_ONCE);
  assert.equal(h.lastToolResult().error, false);
  assert.match(h.lastToolResult().text, /HERON_8/);
});

test("a compaction after a reply the window cut brings the search in the request that asks for it again", async (t) => {
  covers(t, "conversation-archive#tool-within-step");
  const features = [...FEATURES, "compaction-limits-and-refusals", "output-cut-recovery"];
  const h = await harness(t, {
    features,
    agents: [smallAgent()],
    options: contextOptions({
      "compaction-strategy": { compactionStrategy: "rolling" },
      "rolling-drop": { headroomPercent: 25, dropNotice: true },
      "output-cut-recovery": { lengthContinuations: null, answerContinuation: "message" },
      "conversation-archive": { conversationArchive: "searchable", autoRecall: false, transcriptFile: false },
    }, features),
    script: [say("Done a."), say("Done b."), say("The answer is fo", { finish: "length", usage: { prompt_tokens: 1200, completion_tokens: 800 } }), say("ur."), say("Later.")],
  });
  for (const word of ["a", "b"]) await h.send(long(word, 1200));
  assert.equal((await h.send("What is two plus two?")).text, "The answer is four.");
  await h.send("Thanks.");
  assert.deepEqual(agentRequests(h).map(searches), [false, false, false, true, true]);
  assert.deepEqual(toolChanges(h), CAME_ONCE);
});

test("a compaction for a switch to a model with a smaller window brings the search in the first request to it", async (t) => {
  covers(t, "conversation-archive#tool-within-step");
  const models = [{ providerId: SCRIPTED.provider, modelId: "lead", contextWindow: 8000, maxOutput: 400 }, { providerId: SCRIPTED.provider, modelId: "small", contextWindow: 2000, maxOutput: 400 }];
  const h = await harness(t, {
    features: [...FEATURES, "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["set_model"], models }, { id: "small" }],
    options: options({ autoRecall: false }, "rolling"),
    script: { lead: [say("One."), say("Two."), say("Three."), call("set_model", { model: "small" })], small: [say("Switched."), say("Again.")] },
  });
  for (const word of ["a", "b", "c"]) await h.send(long(word, 2400));
  await h.send("Switch to the small model.");
  await h.send("And now?");
  assert.ok(compactions(h).length >= 1);
  assert.deepEqual(h.requests("lead").map(searches), [false, false, false, false]);
  assert.deepEqual(h.requests("small").map(searches), [true, true]);
  assert.deepEqual(toolChanges(h).filter((change) => change !== "header"), ["tool-addition knowledge_search"]);
});

test("a launched agent has the search from the request after its own first compaction, and the one that launched it does not", async (t) => {
  covers(t, "conversation-archive#tool-with-compaction");
  const h = await harness(t, {
    features: [...FEATURES, "agent-definition", "subagents", "agent-messaging"],
    agents: [smallAgent({ contextWindow: 8000, tools: ["subagent"] }), smallAgent({ id: "coder", contextWindow: 8000, tools: ["write"] })],
    swarm: { subagents: { enabled: true, parallel: 1, serial: null, agentIds: ["coder"] } },
    options: options({ autoRecall: false }),
    script: { lead: [call("subagent", { description: "write", prompt: "Write the files.", agent: "coder" }), say("Done.")], coder: [...Array.from({ length: 7 }, (_, index) => heavy(index)), say("Written.")] },
  });
  await h.send("Get the files written.");
  const { session } = h.eventsOf("agent").find((event) => event.agentId === "coder" && event.change === "started");
  comesWithCompaction(agentRequests(h, "coder"), lostFirst);
  assert.deepEqual(toolChanges(h, session), CAME_ONCE);
  assert.deepEqual(agentRequests(h, "lead").map(searches), [false, false]);
  assert.deepEqual(toolChanges(h), []);
});

test("after a restart a compacted conversation has the search from its first request, and it finds what was archived before", async (t) => {
  covers(t, "conversation-archive#tool-after-restart");
  const h = await compacted(t, { facts: ["The vault code is QX_7719.", "Another fact."], archive: { autoRecall: false }, script: [call("knowledge_search", { query: "QX_7719", scope: "conversation" }), say("Found."), say("Noted."), say("Noted too."), call("knowledge_search", { query: "vault code gate code", scope: "conversation" }), say("Both.")] });
  const { session, id } = h.node;
  await h.node.close();
  const again = await h.open({ session, id });
  assert.equal((await again.send("What was QX_7719?")).text, "Found.");
  assert.deepEqual(agentRequests(h).map(searches), [false, false, true, true]);
  assert.match(toolResults(agentRequests(h).at(-1)).at(-1).text, /user: The vault code is QX_7719\./);
  await again.send("The gate code is LYNX_6.");
  await again.send("One more fact.");
  await again.command("compact", { session });
  await again.send("Which codes were there?");
  const { text } = toolResults(agentRequests(h).at(-1)).at(-1);
  const turnOf = (code) => Number(text.match(new RegExp(`turn="(\\d+)">\nuser: The ${code} code`))?.[1]);
  assert.ok(turnOf("gate") > turnOf("vault"), text);
});

test("an agent that lists knowledge_search and searches its conversation before a compaction is told that nothing was removed", async (t) => {
  covers(t, "conversation-archive#nothing-removed-yet", "tool.knowledge_search:conversation");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 8000, tools: ["knowledge_search"] })],
    options: options({ autoRecall: false }),
    script: [call("knowledge_search", { query: "the vault code", scope: "conversation" }), say("Nothing yet.")],
  });
  await h.send("What was the vault code?");
  assert.equal(h.lastToolResult().text, NOTHING_REMOVED);
});

test("after a compaction the newest message starts with a recall block of at most four passages that match it", async (t) => {
  covers(t, "conversation-archive#recall-block", "conversation-archive.autoRecall:on");
  const facts = ["The deploy host is HOST_ALPHA_9.", "The release name is ORCA_7.", "The budget is 4200 euros.", "The team lead is Ines.", "The deploy window is Friday at HOST_ALPHA_9 time.", "Colours: teal and amber."];
  const h = await compacted(t, { facts, script: [say("It is HOST_ALPHA_9.")] });
  await h.send("Which deploy host did we pick, HOST_ALPHA_9 or another?");
  const text = newestUser(h);
  assert.ok(text.startsWith(`${RECALL_OPEN}\nThis conversation was compacted and earlier turns were removed from your context.`), text.slice(0, 200));
  const passages = (text.match(/<chunk /g) ?? []).length;
  assert.ok(passages >= 1 && passages <= 4, `${passages} passages`);
  assert.match(text, /HOST_ALPHA_9\.\nassistant: Noted 1\./);
  assert.ok(text.endsWith("</recalled_conversation>\n\nWhich deploy host did we pick, HOST_ALPHA_9 or another?"));
  assert.deepEqual(recalls(h).map((record) => record.passages), [passages]);
  await h.send("Thanks, and the budget?");
  assert.ok(!newestUser(h).startsWith(RECALL_OPEN), "one recall per compaction");
});

test("a recall takes fewer passages when four do not fit its room, and none when one does not", async (t) => {
  covers(t, "conversation-archive#recall-shrinks");
  // Each archived turn holds a long passage that names the subject, so four passages do not fit 2048 tokens.
  const facts = Array.from({ length: 5 }, (_, index) => `Report ${index + 1} on PROJECT_KITE: ${"kite ".repeat(380)}`);
  const h = await compacted(t, { facts, agent: { contextWindow: 16000 }, script: [say("Two at most.")] });
  await h.send("Tell me about PROJECT_KITE.");
  assert.equal(recalls(h)[0].passages, 2);
  assert.equal((newestUser(h).match(/<chunk /g) ?? []).length, 2);

  // A small window leaves room for no passage after the newest message.
  const tight = await compacted(t, { facts: facts.slice(0, 2), agent: { contextWindow: 2400 }, script: [say("None.")] });
  await tight.send(`Tell me about PROJECT_KITE. ${"Padding to fill the window. ".repeat(180)}`);
  assert.equal(recalls(tight)[0].passages, 0);
  assert.ok(!newestUser(tight).startsWith(RECALL_OPEN));
});

test("a thin newest message recalls with the user's last instruction as the query", async (t) => {
  covers(t, "conversation-archive#thin-query-anchor");
  const instruction = "Please migrate the BILLING_V2 service to the new cluster and keep the old database read-only until Monday.";
  const h = await compacted(t, { facts: ["The BILLING_V2 service runs on node seven.", "Unrelated: lunch is at noon.", instruction], script: [say("Continuing.")] });
  await h.send("continue");
  const [recall] = recalls(h);
  assert.equal(recall.query, "continue");
  assert.equal(recall.anchor, instruction);
  assert.ok(recall.passages >= 1);
  assert.match(newestUser(h), /BILLING_V2 service runs on node seven/);
});

test("a thin newest message with no earlier instruction recalls nothing", async (t) => {
  covers(t, "conversation-archive#thin-query-skipped");
  const h = await compacted(t, { facts: ["ok", "yes", "thanks"], script: [say("Going on.")] });
  await h.send("continue");
  assert.deepEqual(recalls(h).map((record) => record.skipped), ["thin"]);
  assert.equal(newestUser(h), "continue");
});

test("recalled passages never hold the system prompt or an earlier recall block", async (t) => {
  covers(t, "conversation-archive#recall-excludes-own");
  const h = await compacted(t, {
    facts: ["The pager code is PAGER_5521.", "Remember PAGER_5521 for the night shift."],
    agent: { prompt: "You are lead. The secret system word is PAGER_5521." },
    script: [say("First recall."), say("Noted."), say("Second recall.")],
  });
  await h.send("What is PAGER_5521?");
  assert.ok(newestUser(h).startsWith(RECALL_OPEN));
  await h.send("Another turn about PAGER_5521.");
  await h.node.command("compact", { session: h.node.session });
  await h.send("And PAGER_5521 again?");
  const text = newestUser(h);
  assert.ok(text.startsWith(RECALL_OPEN));
  assert.equal(text.split(RECALL_OPEN).length - 1, 1, "one block, no block quoted inside it");
  assert.doesNotMatch(text, /secret system word/);
  assert.equal(recalls(h).length, 2);
});

test("with transcriptFile the whole conversation, dropped turns included, is in .littlewhale/transcript-lead.md after a compaction", async (t) => {
  covers(t, "conversation-archive#transcript-file", "conversation-archive.transcriptFile:on");
  const h = await compacted(t, { facts: ["First fact: FALCON_3.", "Second fact: HERON_8."], archive: { transcriptFile: true }, script: [say("After.")] });
  await h.send("Where are we?");
  const transcript = await readFile(join(h.folder, ".littlewhale", "transcript-lead.md"), "utf8");
  assert.ok(transcript.startsWith("# Chat transcript (lead)\n"));
  for (const text of ["## user\n\nFirst fact: FALCON_3.", "## assistant\n\nNoted 1.", "## user\n\nSecond fact: HERON_8.", "## assistant\n\nNoted 2."]) assert.ok(transcript.includes(text), text);
  assert.doesNotMatch(transcript, /You are lead\./, "the system prompt is not in it");
});

test("without transcriptFile no transcript is written", async (t) => {
  covers(t, "conversation-archive.transcriptFile:off");
  const h = await compacted(t, { facts: ["A fact: WREN_2.", "Another fact."], archive: { transcriptFile: false }, script: [say("After.")] });
  await h.send("Next.");
  assert.ok(!Object.keys(await h.files()).some((path) => path.startsWith(".littlewhale/")));
});

test("with the archive off there is no conversation search, no recall block, and no transcript", async (t) => {
  covers(t, "conversation-archive#off-nothing", "conversation-archive.conversationArchive:off");
  const h = await compacted(t, { facts: ["The code is KESTREL_4.", "More."], archive: { conversationArchive: "off", transcriptFile: true }, script: [say("After."), say("Again.")] });
  await h.send("What is KESTREL_4?");
  await h.send("And now?");
  assert.ok(!toolNames(agentRequests(h).at(-1)).includes("knowledge_search"));
  assert.ok(!newestUser(h).startsWith(RECALL_OPEN));
  assert.equal(recalls(h).length, 0);
  assert.ok(!Object.keys(await h.files()).some((path) => path.startsWith(".littlewhale/")));
});

test("an agent's own archive option wins over the harness's", async (t) => {
  covers(t, "conversation-archive.conversationArchive:per-agent", "conversation-archive.autoRecall:per-agent", "conversation-archive.transcriptFile:per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 8000 })],
    options: options({ conversationArchive: "off", autoRecall: false, transcriptFile: false }),
    agentOptions: { lead: { "conversation-archive": { conversationArchive: "searchable", autoRecall: true, transcriptFile: true } } },
    script: [say("Noted."), say("Noted again."), say("Recalled.")],
  });
  await h.send("The gate code is LYNX_6.");
  await h.send("Another fact.");
  await h.node.command("compact", { session: h.node.session });
  await h.send("What is the LYNX_6 gate code?");
  assert.ok(newestUser(h).startsWith(RECALL_OPEN));
  assert.ok(Object.keys(await h.files()).includes(".littlewhale/transcript-lead.md"));
});

test("with the archive searchable, a checkpoint's block names knowledge_search and the transcript, and a drop's notice names the search", async (t) => {
  covers(t, "conversation-archive#markers-name-search", "checkpoint-reset#search-sentence", "checkpoint-reset#transcript-path", "rolling-drop#drop-notice");
  const h = await compacted(t, { facts: ["One fact: IBIS_1.", "Two facts: IBIS_2."], archive: { transcriptFile: true }, script: [say("After.")] });
  await h.send("Next.");
  const system = wireText(messagesOf(agentRequests(h).at(-1))[0]);
  assert.match(system, /can be retrieved with the knowledge_search tool, scope "conversation"\. The whole conversation so far is also saved as a transcript at .*\.littlewhale\/transcript-lead\.md\./);

  const rolling = await harness(t, {
    features: FEATURES,
    agents: [smallAgent()],
    options: { ...options({ autoRecall: false }, "rolling"), "rolling-drop": { headroomPercent: 25, dropNotice: true } },
    script: ["a", "b", "c", "d", "e"].map((word) => say(`Done ${word}.`)),
  });
  for (const word of ["a", "b", "c", "d", "e"]) await rolling.send(long(word));
  assert.ok(userTexts(agentRequests(rolling).at(-1)).some((text) => /dropped to free context\. Search them with knowledge_search, scope "conversation"\.\]/.test(text)));
});

test("a conversation search says there is no room when the context has none left", async (t) => {
  covers(t, "conversation-archive#search-fits-room", "tool.knowledge_search:failure");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 3000, tools: ["knowledge_search"] })],
    options: options({ autoRecall: false }),
    script: [say("Noted."), say("Noted again."), call("knowledge_search", { query: "the OSPREY_9 code", scope: "conversation" }), say("No room.")],
  });
  await h.send("The code is OSPREY_9.");
  await h.send("Another fact.");
  await h.node.command("compact", { session: h.node.session });
  await h.send(`What was OSPREY_9? ${"Fill the window. ".repeat(420)}`);
  assert.equal(h.lastToolResult().text, NO_ROOM);
  assert.equal(compactions(h).length >= 1, true);
});
