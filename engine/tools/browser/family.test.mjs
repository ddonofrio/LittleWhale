import assert from "node:assert/strict";
import { test } from "node:test";
import { callAsDeclared, toolDeclarations } from "../../definition/arguments.mjs";
import { problemsOfFamily } from "../../definition/options.mjs";
import { decide, refusalText } from "../../features/environment/rule.mjs";
import { chromePrograms, firstPresent, programFile } from "./chrome.mjs";
import family, { hasServers, PLUGIN } from "./family.mjs";
import { TOOL_IDS } from "./texts.mjs";

const lead = { id: "lead", name: "Lead" };
const present = (name) => name === chromePrograms("linux")[1];

test("the browser family is a sound declaration whose tools all need a Chrome or Chromium and have a live class", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  assert.deepEqual(family.tools.map((tool) => tool.id), TOOL_IDS);
  for (const tool of family.tools) {
    assert.deepEqual(tool.needs, { binary: chromePrograms() });
    assert.ok(tool.classes.some((item) => item.id === "live" && item.on === "live"), tool.id);
  }
});

test("a screenshot only reads, unless it is given a file to keep the picture in, whose path is judged as a file tool's", () => {
  const declarations = toolDeclarations([family]);
  const judged = (args) => callAsDeclared(declarations, "browser_screenshot", args).declaration;
  assert.equal(judged({}).readOnly, true);
  assert.equal(judged({ path: "shots/a.png" }).readOnly, false);
  const at = (path, outside = "refuse") => decide({ tool: "browser_screenshot", args: { path }, declaration: judged({ path }), folder: "/work/env", outside });
  assert.deepEqual(at("shots/a.png"), { kind: "allow" });
  assert.deepEqual(at("../a.png"), { kind: "deny", reason: refusalText("browser_screenshot", "/work/a.png", "/work/env") });
  assert.equal(at("/tmp/a.png", "allow-reads").kind, "deny", "reading outside does not let it write there");
});

test("compile mounts the plugin with the first browser present and the agent's browser options", () => {
  const options = {
    "browser-agent-policy": { browserAgent: "visible", browserPermissions: [], browserHistory: "allow", browserLocalOrigins: ["localhost:3000"] },
    "network-egress": { websiteAllowedDomains: ["docs.python.org"], websiteBlockedDomains: [] },
  };
  assert.deepEqual(family.compile({ definition: {}, agent: lead, tools: ["browser_navigate"], options, binaries: present, platform: "linux" }), {
    preset: [{
      id: "littlewhale-browser",
      name: PLUGIN,
      config: { tools: ["browser_navigate"], executable: "google-chrome-stable", headless: false, rules: [], history: "allow", localOrigins: ["http://localhost:3000"], fileScripts: "block", servers: false, policy: { allowedDomains: ["docs.python.org"], blockedDomains: [] } },
    }],
    surface: { browser_navigate: { from: "browser_navigate" } },
  });
});

test("compile without the feature's options runs a headless browser with Studio's asks", () => {
  const out = family.compile({ definition: {}, agent: lead, tools: ["browser_snapshot"], options: {}, binaries: present, platform: "linux" });
  assert.equal(out.preset[0].config.headless, true);
  assert.equal(out.preset[0].config.history, "ask");
  assert.equal(out.preset[0].config.fileScripts, "block");
  assert.deepEqual(out.preset[0].config.rules, []);
});

test("compile leaves the tools out with a note when the browser is off, the network denied, or no browser is found", () => {
  const off = { "browser-agent-policy": { browserAgent: "off" } };
  assert.deepEqual(family.compile({ definition: {}, agent: lead, tools: ["browser_find"], options: off, binaries: present, platform: "linux" }), {
    notes: ["The tool browser_find is not offered to Lead: the harness gives it no browser (browserAgent is off)."],
  });
  const denied = { "network-egress": { shellNetwork: "deny" } };
  assert.match(family.compile({ definition: {}, agent: lead, tools: ["browser_find"], options: denied, binaries: present, platform: "linux" }).notes[0], /its network is denied/);
  assert.match(family.compile({ definition: {}, agent: lead, tools: ["browser_find"], options: {}, binaries: () => false, platform: "linux" }).notes[0], /needs Chrome or Chromium/);
});

test("the run has servers of its own only where some agent runs shell commands under the OS sandbox", () => {
  const at = (sandbox, tools, over = {}, platform = "linux") => hasServers({ agents: [{ id: "lead", tools: [] }, { id: "builder", tools }], agentOptions: over }, { "os-sandbox": { sandbox } }, platform);
  assert.equal(at("os-required", ["bash"]), true);
  assert.equal(at("os-preferred", ["bash"]), true);
  assert.equal(at("off", ["bash"]), false);
  assert.equal(at("os-required", ["read"]), false);
  assert.equal(at("off", ["bash"], { builder: { "os-sandbox": { sandbox: "os-required" } } }), true);
  assert.equal(at("os-preferred", ["bash"], {}, "win32"), false);
  assert.equal(hasServers({ agents: [{ id: "lead", tools: ["bash"] }] }, {}, "linux"), false);
});

test("the browser programs are looked for by platform, the first present wins, and a name is found on the PATH", () => {
  assert.ok(chromePrograms("darwin")[0].endsWith("Google Chrome"));
  assert.ok(chromePrograms("win32")[0].endsWith("chrome.exe"));
  assert.equal(firstPresent(["a", "b", "c"], (name) => name !== "a"), "b");
  assert.equal(firstPresent(["a"], () => false), null);
  assert.equal(programFile("/abs/chrome"), "/abs/chrome");
  assert.equal(programFile("no-such-program-anywhere", { PATH: "/nonexistent" }, "linux"), null);
});
