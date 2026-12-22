import assert from "node:assert/strict";
import { test } from "node:test";
import { asksByMode, approverOf, tableAsks } from "./approvals.mjs";

const TOOLS = { read: { paths: ["file_path"], readOnly: true }, bash: { paths: ["workdir"], commands: ["command"] }, browser_navigate: {}, browser_history: { readOnly: true } };

/** A harness in which no feature asks about a call: what the rules leave to the permission mode. */
const QUIET = {
  "permission-rules": { permissionRules: [], sensitivePaths: [] },
  environment: { outside: "refuse" },
  "os-sandbox": { escalation: "off" },
  "shell-command-policy": { commandBlocklist: "when-unisolated", blockedCommands: ["sudo"] },
  mcp: { mcpApproval: "never" },
  "browser-agent-policy": { browserPermissions: [{ site: "*", open: "allow", signIn: "allow", submit: "allow", click: "allow", unlabelled: "allow", script: "allow" }], browserHistory: "allow" },
  "computer-use-policy": { computerUse: false },
  "repeated-calls": { repeatDetection: "off", repeatAction: "ask" },
  "lifecycle-hooks": { hooks: [], hookFiles: [] },
};

/** What an agent with these tools can ask, by mode, with some options changed. */
const asks = (changes = {}, agent = {}) => {
  const options = Object.fromEntries(Object.entries(QUIET).map(([id, own]) => [id, { ...own, ...changes[id] }]));
  const tools = agent.declarations ?? TOOLS;
  return asksByMode({ definition: { options }, agent: { id: "a", tools: Object.keys(tools), ...agent }, declarations: tools });
};

test("with no feature that asks, the permission mode decides whether a call can ask", () => {
  assert.deepEqual(asks(), { "read-only": "no", ask: "yes", auto: "yes", rules: "yes", off: "unisolated", full: "no" });
  assert.equal(asks({}, { declarations: { read: TOOLS.read } }).auto, "no", "reading never asks under auto");
  assert.equal(asks({}, { declarations: {} }).ask, "no", "an agent without tools has nothing to ask");
});

test("an agent's own rules decide after its mode's: a rule for every call hides what is before it", () => {
  assert.equal(asks({ "permission-rules": { permissionRules: [{ permission: "*", pattern: "*", action: "allow" }] } }).ask, "no");
  assert.equal(asks({ "permission-rules": { permissionRules: [{ permission: "bash", pattern: "git push *", action: "ask" }] } }).full, "yes");
  assert.equal(tableAsks([{ permission: "bash", pattern: "ls *", action: "allow" }], "bash"), "yes", "a call no rule matches asks");
  assert.equal(tableAsks([{ permission: "*", pattern: "*", action: "ask" }, { permission: "bash", pattern: "*", action: "deny" }], "bash"), "no");
});

for (const [what, changes, agent] of [
  ["a sensitive path", { "permission-rules": { sensitivePaths: [".env"] } }],
  ["a path outside the folder", { environment: { outside: "ask" } }],
  ["wider sandbox access", { "os-sandbox": { escalation: "ask" } }],
  ["a plain rm among the blocked commands", { "shell-command-policy": { blockedCommands: ["rm"] } }],
  ["an MCP server's tools", { mcp: { mcpApproval: "risky-verbs" } }, { mcpServers: ["files"] }],
  ["a site of the browser", { "browser-agent-policy": { browserPermissions: [{ site: "*", open: "allow", signIn: "ask" }] } }],
  ["the browser's defaults", { "browser-agent-policy": { browserPermissions: [] } }],
  ["the browser's history", { "browser-agent-policy": { browserHistory: "ask" } }],
  ["the computer", { "computer-use-policy": { computerUse: true } }, { declarations: { computer: {} } }],
  ["a repeated call", { "repeated-calls": { repeatDetection: "consecutive" } }],
  ["a hook", { "lifecycle-hooks": { hookFiles: ["hooks.json"] } }],
]) {
  test(`a harness that asks about ${what} asks under every mode`, () => {
    assert.equal(asks({}, agent).full, "no");
    assert.equal(asks(changes, agent).full, "yes");
  });
}

test("an rm the sandbox decides asks only in a call that runs without it", () => {
  const changes = { "shell-command-policy": { commandBlocklist: "uncontained", blockedCommands: ["rm"] } };
  assert.equal(asks(changes).full, "unisolated");
  assert.equal(asks(changes).off, "unisolated");
  assert.equal(asks(changes).ask, "yes", "the mode's own asks stay");
});

test("an agent is told of the user, of the agent that launched it, of nobody, or that nothing asks", () => {
  const approver = (own = {}) => approverOf({ asks: "yes", isolated: true, answered: true, subagent: false, flow: {}, ...own });
  assert.equal(approver(), "user");
  assert.equal(approver({ asks: "no" }), "nothing-asks");
  assert.equal(approver({ asks: "unisolated" }), "nothing-asks");
  assert.equal(approver({ asks: "unisolated", isolated: false }), "user");
  assert.equal(approver({ answered: false }), "nobody");
  assert.equal(approver({ answered: false, flow: { noAnswererBehavior: "run-ungated" } }), "nothing-asks", "it runs as if approved");
  assert.equal(approver({ subagent: true }), "user");
  assert.equal(approver({ subagent: true, flow: { subagentApprovals: "reject" } }), "nobody");
  for (const answered of [true, false]) {
    assert.equal(approver({ answered, subagent: true, flow: { approvalsDecidedBy: "agents", subagentApprovals: "reject" } }), "parent");
    assert.equal(approver({ answered, flow: { approvalsDecidedBy: "agents" } }), "nothing-asks", "a lead's own call runs");
    assert.equal(approver({ answered, asks: "no", subagent: true, flow: { approvalsDecidedBy: "agents" } }), "nothing-asks");
  }
  assert.equal(approver({ flow: { subagentApprovals: "reject" } }), "user", "the agent that is no subagent still asks");
});
