// The permission-rules feature through the public API: the last matching rule decides, a call no rule matches asks,
// a denied permission hides its tools, sensitive paths ask, protected paths are never saved, ignore files refuse, and
// a classify rule asks only about what the risk classifier judges high-risk.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

const FEATURES = ["permission-rules", "approval-flow"];

const rule = (permission, pattern, action) => ({ permission, pattern, action });

/** A harness whose lead runs each call in turn, then answers, under these rules; approvals answered as `choice`. */
function run(t, script, { rules = [], choice = "once", options = {}, features = FEATURES, tools = ["bash", "read", "write"], answer = () => ({ choice }), ...rest } = {}) {
  return harness(t, {
    features,
    agents: [{ tools }],
    client: { approvals: true },
    options: { ...options, "permission-rules": { permissionRules: rules, ...options["permission-rules"] }, "approval-flow": { rejectEndsTurn: false, ...options["approval-flow"] } },
    answer,
    script: [...script, say("Done.")],
    ...rest,
  });
}

/** The text of the result of each tool call, in order. */
const results = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1)?.text ?? "");

test("the last matching rule decides: rm is refused with the rule named, ls runs; reversed, rm runs", async (t) => {
  covers(t, "permission-rules#last-match-wins", "permission-rules#deny-continues", "permission-rules.permissionRules:many");
  const denied = await run(t, [call("bash", { command: "rm -f gone", description: "Run it" }), call("bash", { command: "ls", description: "Run it" })], { rules: [rule("bash", "*", "allow"), rule("bash", "rm *", "deny")] });
  const answer = await denied.send("Clean up.");
  assert.equal(answer.text, "Done.");
  const [rm, ls] = results(denied);
  assert.equal(rm, `Error: The user has specified a rule which prevents you from using this specific tool call. Here are some of the relevant rules ${JSON.stringify([{ permission: "bash", pattern: "rm *", action: "deny" }])}`);
  assert.doesNotMatch(ls, /prevents you/);
  assert.equal(denied.eventsOf("interaction").length, 0);
  const decided = denied.sessionEvents(denied.node.session).filter((event) => event.type === "plugin:littlewhale/permission-rules");
  assert.equal(decided.length, 1);
  const reversed = await run(t, [call("bash", { command: "rm -f gone", description: "Run it" })], { rules: [rule("bash", "rm *", "deny"), rule("bash", "*", "allow")] });
  await reversed.send("Clean up.");
  assert.doesNotMatch(results(reversed)[0], /prevents you/);
});

test("a rule with a trailing \" *\" matches the command alone", async (t) => {
  covers(t, "permission-rules#optional-tail", "permission-rules.permissionRules:one");
  const h = await run(t, [call("bash", { command: "git status", description: "Run it" })], { rules: [rule("bash", "git status *", "allow")] });
  await h.send("Status.");
  assert.equal(h.eventsOf("interaction").length, 0);
});

test("a shell command is matched on its whole text", async (t) => {
  covers(t, "permission-rules#whole-command");
  const h = await run(t, [call("bash", { command: "echo a && echo b", description: "Run it" })], { rules: [rule("bash", "echo *", "allow")] });
  await h.send("Echo.");
  assert.equal(h.eventsOf("interaction").length, 0);
});

test("a call no rule matches asks", async (t) => {
  covers(t, "permission-rules#no-match-asks", "permission-rules.permissionRules:empty", "preset:littlewhale");
  const h = await run(t, [call("bash", { command: "echo hi", description: "Run it" })]);
  await h.send("Echo.");
  assert.equal(h.eventsOf("interaction").length, 1);
  assert.equal(h.eventsOf("interaction")[0].permission, "bash");
  assert.deepEqual(h.eventsOf("interaction")[0].patterns, ["echo hi"]);
});

test("permissionRules are each agent's: a rule set for the lead decides its calls", async (t) => {
  covers(t, "permission-rules.permissionRules:per-agent");
  const h = await run(t, [call("bash", { command: "echo hi", description: "Run it" })], { agentOptions: { lead: { "permission-rules": { permissionRules: [rule("*", "*", "allow")] } } } });
  await h.send("Echo.");
  assert.equal(h.eventsOf("interaction").length, 0);
});

test("when edit's last rule denies everything, write is not offered to the model", async (t) => {
  covers(t, "permission-rules#deny-hides");
  const h = await run(t, [], { rules: [rule("*", "*", "allow"), rule("edit", "*", "deny")] });
  await h.send("Hello.");
  const names = toolNames(h.requests()[0]);
  assert.ok(names.includes("read"));
  assert.ok(!names.includes("write"));
});

test("under read * allow, reading .env asks and .env.example runs; with no sensitive paths .env runs", async (t) => {
  covers(t, "permission-rules#sensitive-asks", "permission-rules.sensitivePaths:many", "permission-rules.sensitivePaths:empty");
  const files = { ".env": "KEY=1", ".env.example": "KEY=" };
  const script = [call("read", { file_path: ".env.example" }), call("read", { file_path: ".env" })];
  const h = await run(t, script, { rules: [rule("*", "*", "allow")], files });
  await h.send("Read.");
  assert.equal(h.eventsOf("interaction").length, 1);
  assert.deepEqual(h.eventsOf("interaction")[0].patterns, [".env"]);
  assert.deepEqual(h.eventsOf("interaction")[0].always, []);
  const open = await run(t, script, { rules: [rule("*", "*", "allow")], files, options: { "permission-rules": { sensitivePaths: [] } } });
  await open.send("Read.");
  assert.equal(open.eventsOf("interaction").length, 0);
});

test("one sensitive path asks about that path only", async (t) => {
  covers(t, "permission-rules.sensitivePaths:one");
  const h = await run(t, [call("read", { file_path: "a.pem" }), call("read", { file_path: "a.txt" })], { rules: [rule("*", "*", "allow")], files: { "a.pem": "x", "a.txt": "y" }, options: { "permission-rules": { sensitivePaths: ["*.pem"] } } });
  await h.send("Read.");
  assert.deepEqual(h.eventsOf("interaction").map((event) => event.patterns), [["a.pem"]]);
});

test("always about a protected path saves nothing: the next identical call asks again", async (t) => {
  covers(t, "permission-rules#protected-not-saved", "permission-rules.protectedPaths:many");
  const script = [call("write", { file_path: "AGENTS.md", content: "1" }), call("write", { file_path: "AGENTS.md", content: "2" })];
  const h = await run(t, script, { rules: [rule("*", "*", "allow"), rule("edit", "*", "ask")], answer: (request) => ({ choice: request.choices.includes("always") ? "always" : "once" }) });
  await h.send("Write.");
  assert.equal(h.eventsOf("interaction").length, 2);
  assert.deepEqual(h.eventsOf("interaction")[0].always, []);
  assert.ok(!h.eventsOf("interaction")[0].choices.includes("always"));
});

test("with one protected path, always saves for other paths; with none, AGENTS.md is saved too", async (t) => {
  covers(t, "permission-rules.protectedPaths:one", "permission-rules.protectedPaths:empty");
  const rules = [rule("*", "*", "allow"), rule("edit", "*", "ask")];
  const one = await run(t, [call("write", { file_path: "x.md", content: "1" }), call("write", { file_path: "x.md", content: "2" })], { rules, choice: "always", options: { "permission-rules": { protectedPaths: ["secret.md"] } } });
  await one.send("Write.");
  assert.equal(one.eventsOf("interaction").length, 1);
  const none = await run(t, [call("write", { file_path: "AGENTS.md", content: "1" }), call("write", { file_path: "AGENTS.md", content: "2" })], { rules, choice: "always", options: { "permission-rules": { protectedPaths: [] } } });
  await none.send("Write.");
  assert.equal(none.eventsOf("interaction").length, 1);
});

test("an ignore file refuses the paths it names and allows its ! lines", async (t) => {
  covers(t, "permission-rules#ignore-file", "permission-rules.ignoreFiles:one");
  const files = { ".littlewhaleignore": "secrets/\n!secrets/ok.txt\n", "secrets/a.txt": "hidden", "secrets/ok.txt": "fine" };
  const h = await run(t, [call("read", { file_path: "secrets/a.txt" }), call("read", { file_path: "secrets/ok.txt" })], { rules: [rule("*", "*", "allow")], files });
  await h.send("Read.");
  const [hidden, fine] = results(h);
  assert.match(hidden, /prevents you from using this specific tool call/);
  assert.match(fine, /fine/);
});

test("with no ignore files the paths run; with two, both are read", async (t) => {
  covers(t, "permission-rules.ignoreFiles:empty", "permission-rules.ignoreFiles:many");
  const files = { ".a": "one.txt\n", ".b": "two.txt\n", "one.txt": "1", "two.txt": "2" };
  const script = [call("read", { file_path: "one.txt" }), call("read", { file_path: "two.txt" })];
  const none = await run(t, script, { rules: [rule("*", "*", "allow")], files, options: { "permission-rules": { ignoreFiles: [] } } });
  await none.send("Read.");
  assert.ok(results(none).every((text) => !/prevents you/.test(text)));
  const two = await run(t, script, { rules: [rule("*", "*", "allow")], files, options: { "permission-rules": { ignoreFiles: [".a", ".b"] } } });
  await two.send("Read.");
  assert.ok(results(two).every((text) => /prevents you/.test(text)));
});

test("a classify rule asks about a high-risk call and runs another; without the classifier it asks", async (t) => {
  covers(t, "permission-rules#classify-asks-risky");
  const script = [call("bash", { command: "ls", description: "Run it" }), call("bash", { command: "rm -rf build", description: "Run it" })];
  const h = await run(t, script, { rules: [rule("bash", "*", "classify")], features: [...FEATURES, "risk-classifier"], choice: "reject" });
  await h.send("Clean.");
  assert.equal(h.eventsOf("interaction").length, 1);
  assert.match(h.eventsOf("interaction")[0].reason, /high-risk/);
  const bare = await run(t, script, { rules: [rule("bash", "*", "classify")], choice: "once" });
  await bare.send("Clean.");
  assert.equal(bare.eventsOf("interaction").length, 2);
});

test("a rule that names a tool alias by its own name is refused when the node opens, with the permission to name instead", async (t) => {
  covers(t, "permission-rules#alias-named-refused");
  const openPage = {
    name: "open_page",
    description: "Open a page of the notes by its title.",
    parameters: JSON.stringify({ type: "object", properties: { title: { type: "string" } }, required: ["title"] }),
    calls: "read",
    arguments: JSON.stringify({ file_path: "pages/{title}.md" }),
    replaces: false,
  };
  const opened = run(t, [], {
    features: ["tool-aliases", ...FEATURES],
    rules: [rule("*", "*", "allow"), rule("open_page", "*", "deny")],
    agentOptions: { lead: { "tool-aliases": { aliases: [openPage] } } },
  });
  await assert.rejects(opened, /The permission rule open_page \* deny of .+ names open_page, another name for read, and decides none of its calls: .+ Write the rule for the permission read instead, with a pattern of what that call names\./);
});
