// The tool-aliases feature through the public API, on the scripted model: an alias offered beside its target, a
// call of it that runs the target with mapped arguments, the target left out under replaces, a failure of the target
// as the alias's result, and a rule whose texts are not JSON refused when the node opens.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import toolAliases from "../feature.mjs";

const ID = "tool-aliases";

/** An alias rule as the option holds it, with the given fields over one that opens a page with read. */
const alias = (own = {}) => ({
  name: "open_page",
  description: "Open a page of the notes by its title.",
  parameters: JSON.stringify({ type: "object", properties: { title: { type: "string", description: "The page's title." } }, required: ["title"] }),
  calls: "read",
  arguments: JSON.stringify({ file_path: "pages/{title}.md" }),
  replaces: false,
  ...own,
});

/** A harness whose lead reads and writes, with the aliases given to the lead as its own option. */
function aliased(t, aliases, script, spec = {}) {
  return harness(t, {
    features: [toolAliases],
    agents: [{ tools: ["read", "write"] }],
    files: { "pages/intro.md": "The first page." },
    agentOptions: { lead: { [ID]: { aliases } } },
    script,
    ...spec,
  });
}

test("a call of the alias runs the target with mapped arguments", async (t) => {
  covers(t, "tool-aliases#runs-target", "tool-aliases#offered", "tool-aliases.aliases:one");
  const h = await aliased(t, [alias()], [call("open_page", { title: "intro" }), say("Done.")]);
  assert.equal((await h.send("Open the intro.")).text, "Done.");
  const offered = toolNames(h.requests()[0]);
  assert.ok(offered.includes("open_page") && offered.includes("read"), `offered: ${offered.join(", ")}`);
  const schema = h.requests()[0].body.tools.find((tool) => tool.function.name === "open_page").function;
  assert.equal(schema.description, "Open a page of the notes by its title.");
  assert.deepEqual(schema.parameters.required, ["title"]);
  assert.match(toolResults(h.requests()[1]).at(-1).text, /The first page\./);
});

test("with replaces, the target is not offered, and the alias still runs it", async (t) => {
  covers(t, "tool-aliases#replaces-hidden");
  const h = await aliased(t, [alias({ replaces: true })], [call("open_page", { title: "intro" }), say("Done.")]);
  await h.send("Open the intro.");
  for (const request of h.requests()) {
    const offered = toolNames(request);
    assert.ok(offered.includes("open_page") && !offered.includes("read") && offered.includes("write"), `offered: ${offered.join(", ")}`);
  }
  assert.match(toolResults(h.requests()[1]).at(-1).text, /The first page\./);
});

test("one agent's aliases and replaced targets leave another agent's tools alone", async (t) => {
  covers(t, "tool-aliases.aliases:per-agent");
  const h = await harness(t, {
    features: [toolAliases, "agent-definition"],
    agents: [{ tools: ["read"] }, { id: "critic", tools: ["read"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    files: { "pages/intro.md": "The first page." },
    options: { "agent-definition": { startAgents: "all-marked" } },
    agentOptions: { lead: { [ID]: { aliases: [alias({ replaces: true })] } } },
    script: { lead: [say("Lead done.")], critic: [say("Critic done.")] },
  });
  await h.send("Read the intro.");
  await h.requested(1, "critic");
  for (const request of h.requests("lead")) {
    const offered = toolNames(request);
    assert.ok(offered.includes("open_page") && !offered.includes("read"), `lead offered: ${offered.join(", ")}`);
  }
  for (const request of h.requests("critic")) {
    const offered = toolNames(request);
    assert.ok(offered.includes("read") && !offered.includes("open_page"), `critic offered: ${offered.join(", ")}`);
  }
});

test("each of several aliases runs its own target", async (t) => {
  covers(t, "tool-aliases.aliases:many");
  const save = alias({
    name: "save_page",
    description: "Save a page of the notes.",
    parameters: JSON.stringify({ type: "object", properties: { title: { type: "string" }, text: { type: "string" } }, required: ["title", "text"] }),
    calls: "write",
    arguments: JSON.stringify({ file_path: "pages/{title}.md", content: "{text}" }),
  });
  const h = await aliased(t, [alias(), save], [call("save_page", { title: "two", text: "The second page." }), call("open_page", { title: "two" }), say("Done.")]);
  await h.send("Write and read a page.");
  assert.equal((await h.files())["pages/two.md"], "The second page.");
  assert.match(toolResults(h.requests()[2]).at(-1).text, /The second page\./);
});

test("without aliases the agent is offered its tools alone", async (t) => {
  covers(t, "tool-aliases.aliases:empty");
  const h = await aliased(t, [], [say("Done.")]);
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]).sort(), ["read", "write"]);
});

test("a failure of the target is the alias's error result", async (t) => {
  covers(t, "tool-aliases#target-failure");
  const h = await aliased(t, [alias()], [call("open_page", { title: "missing" }), say("Done.")]);
  await h.send("Open a missing page.");
  const result = h.lastToolResult();
  assert.equal(result.name, "open_page");
  assert.equal(result.error, true);
  assert.match(result.text, /missing\.md/);
});

test("the target's policies apply to the mapped arguments", async (t) => {
  covers(t, "tool-aliases#target-policy");
  const outside = alias({ arguments: JSON.stringify({ file_path: "/etc/{title}" }) });
  const h = await aliased(t, [outside], [call("open_page", { title: "hosts" }), say("Done.")], { features: [toolAliases, "environment"] });
  await h.send("Open a page outside the folder.");
  const result = h.lastToolResult();
  assert.equal(result.name, "open_page");
  assert.equal(result.error, true);
});

test("a rule whose parameters or arguments text is not JSON, or not of its shape, is refused when the node opens", async (t) => {
  covers(t, "tool-aliases#not-json-refused");
  await assert.rejects(aliased(t, [alias({ parameters: "{type: object" })], [say("never")]), /The tool alias "open_page" of .+: its parameters are not JSON/);
  await assert.rejects(aliased(t, [alias({ arguments: "file_path: {title}" })], [say("never")]), /its arguments are not JSON/);
  await assert.rejects(aliased(t, [alias({ parameters: '{"type":"string"}' })], [say("never")]), /its parameters are not a JSON Schema whose type is "object"/);
  await assert.rejects(aliased(t, [alias({ arguments: '["pages/{title}.md"]' })], [say("never")]), /its arguments are not a JSON object/);
});
