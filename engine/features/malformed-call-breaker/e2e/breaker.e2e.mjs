// The malformed-call-breaker feature through the public API, on the scripted model: a run of invalid-argument
// results ends the turn, and a success, another error, or a new turn starts the count over.
import assert from "node:assert/strict";
import { call, callRaw, covers, harness, say, test } from "../../../testing/index.mjs";
import { BREAKER_CODE, breakerText } from "../rule.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["malformed-call-breaker"];

/** A call of read whose arguments break its schema: `path` instead of the required `file_path`. */
const bad = () => call("read", { path: "a.txt" });
const good = () => call("read", { file_path: "a.txt" });

function breaking(t, limit, script) {
  return harness(t, { features: FEATURES, agents: [{ tools: ["read"] }], files: { "a.txt": "alpha" }, options: { "malformed-call-breaker": { malformedCallLimit: limit } }, script });
}

/** The reason the lead's last turn ended. */
const lastEnd = (h) => h.sessionEvents().findLast((event) => event.type === "turn/end").data.reason;

test("three invalid-argument results in a row end the turn with an error naming the tool, and no fourth request is sent", async (t) => {
  covers(t, "malformed-call-breaker#ends-turn-at-limit", "malformed-call-breaker.malformedCallLimit:typical");
  const h = await breaking(t, 3, [bad(), bad(), bad()]);
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 3);
  const reason = lastEnd(h);
  assert.equal(reason.kind, "error");
  assert.equal(reason.error.code, BREAKER_CODE);
  assert.equal(reason.error.message, breakerText("read", 3));
});

test("with a limit of one, the first invalid-argument result ends the turn", async (t) => {
  covers(t, "malformed-call-breaker.malformedCallLimit:min");
  const h = await breaking(t, 1, [bad()]);
  assert.equal((await h.send("Read a.txt.")).error, true);
  assert.equal(h.requests().length, 1);
  assert.equal(lastEnd(h).error.message, breakerText("read", 1));
});

test("invalid, valid, invalid, invalid: the turn goes on", async (t) => {
  covers(t, "malformed-call-breaker#success-resets");
  const h = await breaking(t, 3, [bad(), good(), bad(), bad(), say("Done.")]);
  assert.equal((await h.send("Read a.txt.")).text, "Done.");
});

test("invalid, an unknown tool, invalid, invalid: the turn goes on", async (t) => {
  covers(t, "malformed-call-breaker#other-error-resets");
  const h = await breaking(t, 3, [bad(), call("nope", {}), bad(), bad(), say("Done.")]);
  assert.equal((await h.send("Read a.txt.")).text, "Done.");
});

test("two invalid results at the end of one turn and one at the start of the next do not end it", async (t) => {
  covers(t, "malformed-call-breaker#new-turn-resets");
  const h = await breaking(t, 3, [bad(), bad(), say("I could not."), bad(), say("Done.")]);
  assert.equal((await h.send("Read a.txt.")).text, "I could not.");
  assert.equal((await h.send("Try again.")).text, "Done.");
});

test("with a limit of 100, four invalid results in a row do not end the turn", async (t) => {
  covers(t, "malformed-call-breaker.malformedCallLimit:max");
  const h = await breaking(t, 100, [bad(), bad(), bad(), bad(), say("Done.")]);
  assert.equal((await h.send("Read a.txt.")).text, "Done.");
});

test("with no limit, four invalid results in a row do not end the turn", async (t) => {
  covers(t, "malformed-call-breaker.malformedCallLimit:unlimited");
  const h = await breaking(t, null, [bad(), bad(), bad(), bad(), say("Done.")]);
  assert.equal((await h.send("Read a.txt.")).text, "Done.");
});

test("with repair reporting them, three unreadable argument texts in a row end the turn, and healed ones do not count", async (t) => {
  const unreadable = () => callRaw("read", '{"file_path": "a');
  const reported = await harness(t, {
    features: ["tool-call-repair", ...FEATURES],
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "alpha" },
    options: { "tool-call-repair": { repairToolNames: "off", repairArguments: "report" }, "malformed-call-breaker": { malformedCallLimit: 3 } },
    script: [unreadable(), unreadable(), unreadable()],
  });
  assert.equal((await reported.send("Read a.txt.")).error, true);
  assert.equal(lastEnd(reported).error.code, BREAKER_CODE);
  const healed = await harness(t, {
    features: ["tool-call-repair", ...FEATURES],
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "alpha" },
    options: { "tool-call-repair": { repairToolNames: "off", repairArguments: "heal" }, "malformed-call-breaker": { malformedCallLimit: 3 } },
    script: [callRaw("read", "{'file_path': 'a.txt'}"), bad(), callRaw("read", "{'file_path': 'a.txt',}"), bad(), bad(), say("Done.")],
  });
  assert.equal((await healed.send("Read a.txt.")).text, "Done.");
});
