import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import code, { nativeNote, presentationOf } from "./family.mjs";

const definition = (agentOptions = {}) => ({ options: { "tool-presentation": { toolPresentation: "native" } }, agentOptions });

test("the code family is a sound declaration whose run_code has every class but parameter groups", () => {
  assert.deepEqual(problemsOfFamily(code), []);
  assert.deepEqual(code.tools[0].classes.map((item) => item.id), ["valid", "invalid-arguments", "failure", "boundary", "limits", "live"]);
});

test("an agent's presentation is its own setting, else the harness's, else native", () => {
  assert.equal(presentationOf(definition(), { id: "lead" }), "native");
  assert.equal(presentationOf(definition({ lead: { "tool-presentation": { toolPresentation: "ptc" } } }), { id: "lead" }), "ptc");
  assert.equal(presentationOf({ options: {} }, { id: "lead" }), "native");
});

test("run_code mounts nothing; under native presentation a note says it is not offered", () => {
  assert.deepEqual(code.compile({ definition: definition(), agent: { id: "lead", name: "Lead" }, tools: ["run_code"] }), { notes: [nativeNote("Lead")] });
  assert.equal(nativeNote("Lead"), "The tool run_code is not offered to Lead: its tools are presented natively. Set tool presentation to programs (ptc) for Lead to give it run_code over its other tools.");
  const ptc = definition({ lead: { "tool-presentation": { toolPresentation: "ptc" } } });
  assert.deepEqual(code.compile({ definition: ptc, agent: { id: "lead", name: "Lead" }, tools: ["run_code"] }), { notes: [] });
});
