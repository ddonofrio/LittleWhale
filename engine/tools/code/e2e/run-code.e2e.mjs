// The code family's `run_code` through the public API, on an agent whose tools are presented as programs: a
// program that reads a file, arguments that break the schema, a program that fails, a program that reaches for a
// tool the agent was not given and a direct call to one it was, and a program past its nested-call allowance.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["tool-presentation"];

const PTC = { "tool-presentation": { toolPresentation: "ptc" } };

/**
 * A test feature that sets the program executor's nested-call rate (`ptcLimits`): at one call a minute, a program
 * given a minute may make one nested call, whatever the load on the machine.
 */
const oneCallAMinute = {
  id: "ptc-limits-fixture",
  title: "PTC limits fixture",
  summary: "Sets the nested-call rate of programs.",
  options: [],
  behaviors: [],
  compile: () => ({ executor: { ptcLimits: { maxSubCallsPerMinute: 1 } } }),
};

/** A harness whose lead, presented as programs with `tools`, makes one call and then answers. */
function program(t, step, tools = ["read", "grep"]) {
  return harness(t, { features: FEATURES, agents: [{ tools }], options: PTC, files: { "a.txt": "alpha", "b.txt": "beta" }, script: [step, say("Done.")] });
}

const runCode = (code, extra = {}) => call("run_code", { code, description: "Run a program", ...extra });

test("a program reads a file through its read binding, and the model gets what it inspected", async (t) => {
  covers(t, "tool.run_code:valid");
  const h = await program(t, runCode("const a = await tools.read({ file_path: 'a.txt' }); const b = await tools.read({ file_path: 'b.txt' }); inspect(a, b)"));
  await h.send("Read both files.");
  const result = h.lastToolResult();
  assert.equal(result.name, "run_code");
  assert.equal(result.error, false);
  assert.match(result.text, /alpha/);
  assert.match(result.text, /beta/);
});

test("run_code without its description comes back as an error naming the argument", async (t) => {
  covers(t, "tool.run_code:invalid-arguments");
  const h = await program(t, call("run_code", { code: "inspect(1)" }));
  await h.send("Run it.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /description/);
});

test("a program that throws is reported as a failed run with its message", async (t) => {
  covers(t, "tool.run_code:failure");
  const h = await program(t, runCode("throw new Error('the program gave up')"));
  await h.send("Run it.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /code run failed/);
  assert.match(result.text, /the program gave up/);
});

test("a program cannot call a tool the agent was not given, and the agent cannot call its tools directly", async (t) => {
  covers(t, "tool.run_code:boundary");
  // tool-fs-search registers glob beside grep; this agent has only grep.
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["grep"] }],
    options: PTC,
    files: { "a.txt": "alpha" },
    script: [runCode("inspect(typeof tools.glob, typeof tools.grep)"), call("grep", { pattern: "alpha" }), say("Done.")],
  });
  await h.send("Look around.");
  const results = h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => event.data.message);
  const text = (message) => message.content.map((part) => part.text ?? "").join("");
  assert.match(text(results[0]), /undefined function/);
  assert.equal(results[1].isError, true);
  assert.match(text(results[1]), /unknown tool "grep": only `run_code` is callable directly — call `grep` from inside a `run_code` program instead/);
  assert.equal(h.sessionEvents().filter((event) => event.type === "tool/ptc-dispatch").length, 0);
});

test("a program past its nested-call allowance is stopped, and the call that went over does not run", async (t) => {
  covers(t, "tool.run_code:limits");
  const h = await harness(t, {
    features: [...FEATURES, oneCallAMinute],
    agents: [{ tools: ["read", "grep"] }],
    options: PTC,
    files: { "a.txt": "alpha", "b.txt": "beta" },
    script: [runCode("await tools.read({ file_path: 'a.txt' }); await tools.read({ file_path: 'b.txt' }); inspect('both')", { timeoutMs: 60_000 }), say("Done.")],
  });
  await h.send("Read both.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /code run failed/);
  assert.doesNotMatch(result.text, /both/);
  assert.equal(h.sessionEvents().filter((event) => event.type === "tool/ptc-dispatch").length, 1);
});
