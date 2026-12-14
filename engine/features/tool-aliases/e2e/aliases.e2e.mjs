// The tool-aliases feature through the public API, on the scripted model: an alias offered beside its target, a
// call of it that runs the target with mapped arguments, the target left out under replaces, a failure of the target
// as the alias's result, and a rule whose texts are not JSON refused when the node opens.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { PLAIN_RM_REFUSED, plainRmAskText } from "../../shell-command-policy/rule.mjs";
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

test("a rule that denies every call of the target hides the alias with it", async (t) => {
  covers(t, "tool-aliases#judged-as-target");
  const h = await aliased(t, [alias()], [say("Done.")], {
    features: [toolAliases, "permission-rules"],
    agentOptions: { lead: { [ID]: { aliases: [alias()] }, "permission-rules": { permissionRules: [{ permission: "*", pattern: "*", action: "allow" }, { permission: "read", pattern: "*", action: "deny" }] } } },
  });
  await h.send("Open the intro.");
  const offered = toolNames(h.requests()[0]);
  assert.ok(!offered.includes("read") && !offered.includes("open_page") && offered.includes("write"), `offered: ${offered.join(", ")}`);
});

/** Answer every approval once. */
const approving = { client: { approvals: true }, answer: (request) => (request.kind === "approval" ? { choice: "once" } : undefined) };

/** The tool and reason of each approval the client was asked for, in order. */
const asked = (h) => h.eventsOf("interaction").filter((event) => event.kind === "approval").map((event) => ({ tool: event.tool, reason: event.reason }));

test("an alias's call that asks is asked about once, and the target's call it makes runs on that answer", async (t) => {
  covers(t, "tool-aliases#asked-once", "tool-aliases#judged-as-target");
  const rules = [{ permission: "*", pattern: "*", action: "allow" }, { permission: "read", pattern: "pages/*", action: "ask" }];
  const h = await aliased(t, [alias()], [call("open_page", { title: "intro" }), call("read", { file_path: "pages/intro.md" }), say("Done.")], {
    features: [toolAliases, "permission-rules", "approval-flow"],
    agentOptions: { lead: { [ID]: { aliases: [alias()] }, "permission-rules": { permissionRules: rules } } },
    ...approving,
  });
  await h.send("Open the intro twice.");
  assert.deepEqual(asked(h), [{ tool: "open_page", reason: "read needs approval for pages/intro.md." }, { tool: "read", reason: "read needs approval for pages/intro.md." }]);
  assert.match(toolResults(h.requests()[1]).at(-1).text, /The first page\./);
  assert.match(toolResults(h.requests()[2]).at(-1).text, /The first page\./);
});

test("the environment judges an alias's call as its target's: a read outside the folder asks once, for the target's reason", async (t) => {
  covers(t, "tool-aliases#judged-as-target", "tool-aliases#asked-once");
  const away = await realpath(await mkdtemp(join(tmpdir(), "lw-away-")));
  t.after(() => rm(away, { recursive: true, force: true }));
  await writeFile(join(away, "far.md"), "Far away.");
  const outside = alias({ arguments: JSON.stringify({ file_path: `${away}/{title}.md` }) });
  const h = await aliased(t, [outside], [call("open_page", { title: "far" }), say("Done.")], {
    features: [toolAliases, "environment", "approval-flow"],
    options: { environment: { outside: "ask" } },
    ...approving,
  });
  await h.send("Open the far page.");
  const [only, ...rest] = asked(h);
  assert.deepEqual(rest, []);
  assert.equal(only.tool, "open_page");
  assert.match(only.reason, new RegExp(`^read wants to reach .*far\\.md, outside the folder `));
  assert.match(h.lastToolResult().text, /Far away\./);
});

test("the shell-command policy judges an alias's call as its target's: a plain rm asks once with bash's reason, and rm -rf is refused before anyone is asked", { skip: process.platform === "win32" && "shell commands run on POSIX" }, async (t) => {
  covers(t, "tool-aliases#judged-as-target", "tool-aliases#asked-once");
  const shell = (name, command) => alias({ name, description: `Run ${command}.`, parameters: JSON.stringify({ type: "object", properties: { path: { type: "string" } }, required: ["path"] }), calls: "bash", arguments: JSON.stringify({ command, description: "Delete" }) });
  const h = await harness(t, {
    features: [toolAliases, "shell-command-policy", "approval-flow"],
    agents: [{ tools: ["bash"] }],
    files: { "a.txt": "a", "sub/c.txt": "c" },
    agentOptions: { lead: { [ID]: { aliases: [shell("delete_file", "rm {path}"), shell("delete_tree", "rm -rf {path}")] } } },
    script: [call("delete_file", { path: "a.txt" }), call("delete_tree", { path: "sub" }), say("Done.")],
    ...approving,
  });
  await h.send("Delete them.");
  assert.deepEqual(asked(h), [{ tool: "delete_file", reason: plainRmAskText(["a.txt"]) }]);
  assert.equal("a.txt" in (await h.files()), false);
  assert.equal(h.lastToolResult().text, `Error: ${PLAIN_RM_REFUSED}`);
  assert.equal((await h.files())["sub/c.txt"], "c");
});

/** An alias of web_fetch that fetches a page of a site. */
const fetchPage = alias({ name: "fetch_page", description: "Fetch a page of the site.", parameters: JSON.stringify({ type: "object", properties: { host: { type: "string" } }, required: ["host"] }), calls: "web_fetch", arguments: JSON.stringify({ url: "https://{host}/page" }) });

test("network egress judges an alias's call as its target's: a blocked site is refused before anyone is asked", async (t) => {
  covers(t, "tool-aliases#judged-as-target");
  const rules = [{ permission: "*", pattern: "*", action: "allow" }, { permission: "web_fetch", pattern: "*", action: "ask" }];
  const h = await harness(t, {
    features: [toolAliases, "network-egress", "permission-rules", "approval-flow"],
    agents: [{ tools: ["web_fetch"] }],
    options: { "network-egress": { websiteBlockedDomains: ["example.com"] } },
    agentOptions: { lead: { [ID]: { aliases: [fetchPage] }, "permission-rules": { permissionRules: rules } } },
    script: [call("fetch_page", { host: "a.example.com" }), say("Done.")],
    ...approving,
  });
  await h.send("Fetch it.");
  assert.deepEqual(asked(h), []);
  assert.equal(h.lastToolResult().text, "Error: Blocked: website access policy disallows a.example.com.");
});

test("network egress hides an alias of a web tool with it from an agent whose network is denied", async (t) => {
  covers(t, "tool-aliases#judged-as-target");
  const h = await harness(t, {
    features: [toolAliases, "network-egress"],
    agents: [{ tools: ["read", "web_fetch"] }],
    options: { "network-egress": { shellNetwork: "deny" } },
    agentOptions: { lead: { [ID]: { aliases: [fetchPage, alias()] } } },
    script: [say("Done.")],
  });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]).sort(), ["open_page", "read"]);
});

test("plan mode judges an alias's call as its target's: an alias of read runs, and an alias of write is refused with write's reason", async (t) => {
  covers(t, "tool-aliases#judged-as-target");
  const save = alias({ name: "save_page", description: "Save a page.", parameters: JSON.stringify({ type: "object", properties: { title: { type: "string" }, text: { type: "string" } }, required: ["title", "text"] }), calls: "write", arguments: JSON.stringify({ file_path: "pages/{title}.md", content: "{text}" }) });
  const h = await aliased(t, [alias(), save], [say("Hello."), call("open_page", { title: "intro" }), call("save_page", { title: "two", text: "Two." }), say("Planned.")], {
    features: [toolAliases, "plan-mode"],
    options: { "plan-mode": { planMode: true, planModeEnforcement: "restrict" } },
    client: { questions: true },
  });
  await h.send("Hello.");
  await h.node.command("plan-mode", { session: h.node.session, active: true });
  await h.send("Plan a page.");
  const [opened, saved] = toolResults(h.requests().at(-1)).map((result) => result.text);
  assert.match(opened, /The first page\./);
  assert.match(saved, /write was refused: in plan mode this agent may only read, and write plan files in \.littlewhale\/plans\./);
  assert.equal((await h.files())["pages/two.md"], undefined);
});

test("a rule whose parameters or arguments text is not JSON, or not of its shape, is refused when the node opens", async (t) => {
  covers(t, "tool-aliases#not-json-refused");
  await assert.rejects(aliased(t, [alias({ parameters: "{type: object" })], [say("never")]), /The tool alias "open_page" of .+: its parameters are not JSON/);
  await assert.rejects(aliased(t, [alias({ arguments: "file_path: {title}" })], [say("never")]), /its arguments are not JSON/);
  await assert.rejects(aliased(t, [alias({ parameters: '{"type":"string"}' })], [say("never")]), /its parameters are not a JSON Schema whose type is "object"/);
  await assert.rejects(aliased(t, [alias({ arguments: '["pages/{title}.md"]' })], [say("never")]), /its arguments are not a JSON object/);
});
