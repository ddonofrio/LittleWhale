import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { commandsText, DSH_APPROVAL_ASK, DSH_APPROVAL_NONE, environmentDetails, kiloEnvironmentText, LITTLEWHALE_APPROVAL_ASK, LITTLEWHALE_APPROVAL_NONE, LITTLEWHALE_NOTHING_ASKS, referencesText, resolveReferences, runtimeContexts } from "./texts.mjs";

test("the environment-context feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile gives an agent a row with its block, style, folder, and the client's approvals; none when nothing is on", () => {
  const definition = { preset: "littlewhale", agents: [{ id: "a", tools: ["bash"] }], options: { "network-egress": { shellNetwork: "allowlist", allowedHosts: ["example.com"] } } };
  const input = (own) => ({ definition, declarations: () => ({ bash: { commands: ["command"] } }), options: { references: [] }, optionsFor: () => own, paths: { environment: "/env" }, client: { approvals: true }, platform: "linux", routes: { scripted: "lw-scripted" } });
  assert.deepEqual(feature.compile(input({ environmentBlock: "runtime-context", perMessageDetails: false })).preset(definition.agents[0]), [{
    id: "littlewhale-environment-context",
    name: PLUGIN,
    config: { asks: { "read-only": "no", ask: "no", auto: "no", rules: "no", off: "no", full: "no" }, flow: { approvalsDecidedBy: "user", noAnswererBehavior: "reject", subagentApprovals: "forward" }, shells: ["bash"], browser: false, network: "allowlist", hosts: ["example.com"], block: "runtime-context", details: false, references: [], style: "littlewhale", folder: "/env", approvals: true, platform: "linux", providers: { "lw-scripted": "scripted" } },
  }]);
  assert.deepEqual(feature.compile(input({ environmentBlock: "off", perMessageDetails: false })).preset(definition.agents[0]), []);
});

test("references resolve inside the folder, and one outside is refused by name", () => {
  assert.deepEqual(resolveReferences([{ name: "d", path: "docs", description: "x" }, { name: "e", path: "/env/e" }], "/env"), [{ name: "d", path: "/env/docs", description: "x" }, { name: "e", path: "/env/e", description: "" }]);
  assert.throws(() => resolveReferences([{ name: "up", path: "../x" }], "/env"), /The reference "up" points to \/x, outside the environment folder \/env/);
});

const NO_SHELL = { shell: false, browser: false, backend: null, network: "allow", hosts: [] };

test("runtime contexts are DeepSeek Harness's under its style and LittleWhale's otherwise", () => {
  const texts = (input) => runtimeContexts({ folder: "/env", commands: NO_SHELL, ...input }).map((context) => context.text);
  assert.equal(texts({ style: "deepseek", approver: "nobody", approvals: false })[1], DSH_APPROVAL_NONE);
  assert.equal(texts({ style: "deepseek", approver: "nobody", approvals: true })[1], DSH_APPROVAL_NONE, "a subagent whose approvals are refused");
  assert.equal(texts({ style: "deepseek", approver: "user", approvals: true })[1], DSH_APPROVAL_ASK);
  assert.deepEqual(texts({ style: "unsloth", approver: "user", approvals: true }), ['Environment folder: "/env". Read and write files only inside it.', "", LITTLEWHALE_APPROVAL_ASK]);
  assert.equal(texts({ style: "littlewhale", approver: "nobody", approvals: false })[2], LITTLEWHALE_APPROVAL_NONE);
  assert.equal(texts({ style: "littlewhale", approver: "nothing-asks", approvals: true })[2], LITTLEWHALE_NOTHING_ASKS);
  assert.deepEqual(runtimeContexts({ style: "unsloth", folder: "/env", approver: "user", approvals: true, commands: NO_SHELL }).map((context) => context.order), [110, 112, 115]);
});

test("what an agent reads of its commands follows the sandbox and the network they have", () => {
  const SANDBOX = "Your commands run in a sandbox: they write only inside the environment folder, and their temporary files go in $TMPDIR, not /tmp.";
  const text = (own = {}) => commandsText({ shell: true, browser: false, backend: "macos-seatbelt", network: "allow", hosts: [], ...own });
  assert.equal(text({ shell: false }), "", "an agent without a shell");
  assert.equal(text({ backend: null, network: "public-only" }), "", "commands nothing confines");
  assert.equal(text(), SANDBOX, "with the whole network, nothing is said of it");
  assert.equal(text({ browser: true }), SANDBOX);
  const LOCAL = "They reach the internet, but no address of this computer (localhost, 127.0.0.1) or its network.";
  assert.equal(text({ network: "public-only" }), `${SANDBOX} ${LOCAL}`);
  assert.equal(text({ network: "public-only", browser: true }), `${SANDBOX} ${LOCAL} The project's own server opens with browser_navigate.`);
  assert.equal(text({ network: "public-only", backend: "bubblewrap", browser: true }), SANDBOX, "bubblewrap closes no address of this computer");
  assert.equal(text({ network: "allowlist", hosts: ["example.com", "localhost", "*.github.com"] }), `${SANDBOX} On the network they reach only example.com, *.github.com.`);
  assert.equal(text({ network: "allowlist" }), `${SANDBOX} They have no network.`);
  assert.equal(text({ network: "deny" }), `${SANDBOX} They have no network.`);
});

test("Kilo Code's <env> block and references, and its per-message details", () => {
  assert.equal(kiloEnvironmentText({ model: "m", providerId: "p", folder: "/env", git: true, platform: "linux" }).split("\n")[4], "  Is directory a git repo: yes");
  assert.equal(referencesText([{ name: "b", path: "/b", description: "" }], "kilo"), "", "Kilo lists only described references");
  assert.equal(referencesText([], "littlewhale"), "");
  assert.equal(referencesText([{ name: "b", path: "/b", description: "" }], "littlewhale"), "Reference folders, to read when they help:\n- b: /b");
  assert.equal(environmentDetails({ now: Date.parse("2026-12-10T08:00:00.500Z"), directory: "/d", root: "/r" }), "\n\n<environment_details>\nMessage time: 2026-12-10T08:00:00Z\nWorking directory: /d\nWorkspace root folder: /r\n</environment_details>");
});
