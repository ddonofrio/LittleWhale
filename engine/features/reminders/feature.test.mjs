import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";

const rule = (when, text, tool = "", percent = 0) => ({ when, text, tool, percent });

test("the reminders feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("the option's when field offers the five moments", () => {
  const option = feature.options.find((item) => item.id === "reminders");
  assert.equal(option.perAgent, true);
  assert.deepEqual(option.fields.find((field) => field.id === "when").choices.map((choice) => choice.id), ["session-start", "after-tool", "after-tool-error", "steps-left", "context-over"]);
});

/** The input compile gets: options for each agent are the harness's with the agent's own over them. */
const input = (definition, options, own = {}) => ({ definition, options, optionsFor: (agent) => ({ ...options, ...own[agent.id] }) });

test("with no rule for any agent, nothing is mounted", () => {
  const definition = { agents: [{ id: "lead" }, { id: "helper" }], options: {} };
  assert.deepEqual(feature.compile(input(definition, { reminders: [] })), {});
});

test("compile gives each agent's rules by preset, the harness's, the placement, and the step limit's options", () => {
  const definition = {
    agents: [{ id: "lead" }, { id: "helper" }],
    options: { nudges: { noticePlacement: "user-message" }, "step-limit": { maxSteps: 10, stepCounting: "tool-rounds", stepLimitAction: "final-pass", stepsLeftNotice: 3 } },
    agentOptions: { helper: { "step-limit": { stepsLeftNotice: 1 } } },
  };
  const own = { helper: { reminders: [rule("steps-left", "Save now.")] } };
  assert.deepEqual(feature.compile(input(definition, { reminders: [] }, own)).root, [{
    id: "littlewhale-reminders",
    name: PLUGIN,
    config: {
      rules: [],
      agents: { "lw-lead": [], "lw-helper": [rule("steps-left", "Save now.")] },
      placement: "user-message",
      steps: { options: { maxSteps: 10, stepCounting: "tool-rounds", stepLimitAction: "final-pass", stepsLeftNotice: 3 }, agents: { "lw-lead": {}, "lw-helper": { stepsLeftNotice: 1 } } },
    },
  }]);
});

test("without the step limit in the definition, there are no steps to count", () => {
  const definition = { agents: [{ id: "lead" }], options: {} };
  const out = feature.compile(input(definition, { reminders: [rule("session-start", "Hello.")] }));
  assert.equal(out.root[0].config.steps, null);
  assert.equal(out.root[0].config.placement, "tool-result");
});
