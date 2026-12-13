import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import stepLimit, { PLUGIN } from "./feature.mjs";
import {
  ACTIONS, BUDGET_EXHAUSTED_NUDGE, budgetSpentByStep, COUNTING, enterStep, FINAL_ANSWER_RETRY_NUDGE, FINAL_ANSWER_TOOL_LIMIT_MESSAGE, limitReached, MAX_STEPS_PROMPT,
  limitsOf, refusal, requestFields, startTurn, stepsLeftDue, stepsLeftText,
} from "./rule.mjs";

const limits = (maxSteps, stepCounting = "tool-rounds", stepLimitAction = "final-pass", stepsLeftNotice = null) => ({ maxSteps, stepCounting, stepLimitAction, stepsLeftNotice });

/** Run steps of one turn: each item says whether the model called a tool and whether one ran. */
function run(config, steps) {
  let state = startTurn(config, 1);
  const out = [];
  steps.forEach((step, index) => {
    const entered = enterStep(config, state, index + 1);
    state = { ...entered.state, called: Boolean(step.called), ran: Boolean(step.ran) };
    out.push({ ...entered, state });
  });
  return out;
}

test("the step-limit feature is a sound declaration whose choices are the rule's values", () => {
  assert.deepEqual(problemsOfFeature(stepLimit), []);
  assert.deepEqual(stepLimit.options[1].choices.map((choice) => choice.id), COUNTING);
  assert.deepEqual(stepLimit.options[2].choices.map((choice) => choice.id), ACTIONS);
});

test("the presets: littlewhale 30 tool rounds, a final pass, and a notice at 5 left; deepseek and kilo no limit; unsloth 50 tool rounds", () => {
  const value = (preset) => stepLimit.options.map((option) => option.presets[preset]);
  assert.deepEqual(value("littlewhale"), [30, "tool-rounds", "final-pass", 5]);
  assert.deepEqual(value("deepseek"), [null, "requests", "prompt", null]);
  assert.deepEqual(value("kilo"), [null, "requests", "prompt", null]);
  assert.deepEqual(value("unsloth"), [50, "tool-rounds", "final-pass", null]);
});

test("the step limit and the steps-left notice may differ per agent; what counts and the action stay the harness's", () => {
  assert.deepEqual(stepLimit.options.map((option) => [option.id, option.perAgent === true]), [["maxSteps", true], ["stepCounting", false], ["stepLimitAction", false], ["stepsLeftNotice", true]]);
  const notice = stepLimit.options[3];
  assert.deepEqual([notice.kind, notice.min, notice.max, notice.unlimited], ["number", 1, 100, true]);
});

test("compile mounts the plugin at the root with the harness's options, each agent's own by preset, and the notice placement", () => {
  const definition = { agents: [{ id: "lead" }, { id: "scout" }, { id: "coder" }] };
  const own = { lead: { maxSteps: 2 }, scout: { maxSteps: null, stepsLeftNotice: 4 } };
  const optionsFor = (agent) => ({ ...limits(3, "tool-rounds", "final-pass", 1), ...own[agent.id] });
  assert.deepEqual(stepLimit.compile({ definition, options: limits(3, "tool-rounds", "final-pass", 1), optionsFor }), {
    root: [{
      id: "littlewhale-step-limit",
      name: PLUGIN,
      config: {
        options: limits(3, "tool-rounds", "final-pass", 1),
        agents: { "lw-lead": { maxSteps: 2, stepsLeftNotice: 1 }, "lw-scout": { maxSteps: null, stepsLeftNotice: 4 }, "lw-coder": { maxSteps: 3, stepsLeftNotice: 1 } },
        placement: "tool-result",
      },
    }],
  });
  const placed = stepLimit.compile({ definition: { ...definition, options: { nudges: { noticePlacement: "user-message" } } }, options: limits(3), optionsFor });
  assert.equal(placed.root[0].config.placement, "user-message");
});

test("an agent's own limit replaces the harness's, no limit included; an unknown agent takes the harness's", () => {
  const agents = { "lw-lead": { maxSteps: 2 }, "lw-scout": { maxSteps: null }, "lw-coder": {} };
  assert.deepEqual(limitsOf(limits(5), agents, "lw-lead"), limits(2));
  assert.deepEqual(limitsOf(limits(5), agents, "lw-scout"), limits(null));
  assert.deepEqual(limitsOf(limits(5), agents, "lw-coder"), limits(5));
  assert.deepEqual(limitsOf(limits(5), agents, "lw-other"), limits(5));
  assert.deepEqual(limitsOf(limits(5), agents, undefined), limits(5));
  assert.deepEqual(limitsOf(limits(5), undefined, "lw-lead"), limits(5));
  assert.deepEqual(limitsOf(limits(5, "requests", "prompt"), agents, "lw-lead"), limits(2, "requests", "prompt"));
  assert.deepEqual(limitsOf(limits(5, "tool-rounds", "final-pass", 3), { "lw-lead": { stepsLeftNotice: null } }, "lw-lead"), limits(5, "tool-rounds", "final-pass", null));
});

test("maxSteps 0 of one agent turns its tools off while another agent keeps them", () => {
  const agents = { "lw-scout": { maxSteps: 0 } };
  assert.equal(startTurn(limitsOf(limits(5), agents, "lw-scout"), 1).phase, "off");
  assert.equal(startTurn(limitsOf(limits(5), agents, "lw-lead"), 1).phase, "normal");
});

test("the texts are the source projects' own", () => {
  assert.match(MAX_STEPS_PROMPT, /^CRITICAL - MAXIMUM STEPS REACHED\n\nThe maximum number of steps allowed for this task has been reached\./);
  assert.match(MAX_STEPS_PROMPT, /Respond with text ONLY\.$/);
  assert.equal(BUDGET_EXHAUSTED_NUDGE, "You have used all available tool calls. Based on everything you have found so far, provide your final answer now. Do not call any more tools.");
  assert.equal(FINAL_ANSWER_RETRY_NUDGE, "Tools are no longer available. Write your answer now from the results above, in plain text.");
  assert.equal(FINAL_ANSWER_TOOL_LIMIT_MESSAGE, "The model asked for another tool after its tools ran out, so it gave no answer. Ask again, or raise Max Tool Calls Per Message if it hit that limit.");
});

test("no limit is never reached; the prompt counts the step itself, the final pass the steps already counted", () => {
  assert.equal(limitReached(limits(null), { step: 1000, counted: 1000 }), false);
  assert.equal(limitReached(limits(3, "requests", "prompt"), { step: 3, counted: 2 }), true);
  assert.equal(limitReached(limits(3, "requests", "prompt"), { step: 2, counted: 1 }), false);
  assert.equal(limitReached(limits(3, "requests", "final-pass"), { step: 3, counted: 2 }), false);
  assert.equal(limitReached(limits(3, "requests", "final-pass"), { step: 4, counted: 3 }), true);
});

test("under prompt, counting requests, step maxSteps and every later one get the last-step prompt", () => {
  const steps = run(limits(2, "requests", "prompt"), [{ called: true, ran: true }, { called: true, ran: true }, { called: true, ran: true }]);
  assert.deepEqual(steps.map((step) => step.messages), [[], [MAX_STEPS_PROMPT], [MAX_STEPS_PROMPT]]);
  assert.ok(steps.every((step) => !step.end && requestFields(step.state) === null));
});

test("counting tool rounds, only a step in which a tool ran counts", () => {
  const steps = run(limits(2), [{ called: true, ran: false }, { called: true, ran: true }, { called: false }, { called: true, ran: true }, {}]);
  assert.deepEqual(steps.map((step) => step.state.counted), [0, 0, 1, 1, 2]);
  assert.deepEqual(steps.map((step) => step.entered), [null, null, null, null, "final"]);
});

test("counting requests, every step counts", () => {
  const steps = run(limits(2, "requests"), [{ called: true, ran: false }, { called: true, ran: false }, {}]);
  assert.deepEqual(steps.map((step) => step.state.counted), [0, 1, 2]);
  assert.equal(steps[2].entered, "final");
});

test("the final pass sends tool_choice none, refuses calls, retries without tools, then ends the turn", () => {
  const steps = run(limits(1), [{ called: true, ran: true }, { called: true }, { called: true }, {}]);
  assert.equal(steps[1].state.phase, "final");
  assert.deepEqual(requestFields(steps[1].state), { toolChoice: "none" });
  assert.equal(refusal(steps[1].state), FINAL_ANSWER_RETRY_NUDGE);
  assert.equal(steps[2].state.phase, "retry");
  assert.deepEqual(requestFields(steps[2].state), { dropTools: true });
  assert.equal(steps[3].end, true);
});

test("a final pass answered in text ends nothing", () => {
  const steps = run(limits(1), [{ called: true, ran: true }, { called: false }]);
  assert.equal(steps[1].end, false);
  assert.equal(refusal(startTurn(limits(1), 1)), null);
});

test("maxSteps 0 in tool rounds turns tools off from the first request; a call there ends the turn", () => {
  const steps = run(limits(0), [{ called: true }, {}]);
  assert.equal(steps[0].state.phase, "off");
  assert.deepEqual(requestFields(steps[0].state), { dropTools: true });
  assert.equal(steps[1].end, true);
  assert.equal(startTurn(limits(0, "requests"), 1).phase, "normal");
});

test("a forced final pass starts at the next step, under either action", () => {
  for (const action of ACTIONS) {
    const config = limits(null, "requests", action);
    const state = { ...enterStep(config, startTurn(config, 1), 1).state, forced: true };
    const next = enterStep(config, state, 2);
    assert.equal(next.entered, "final");
    assert.equal(next.state.forced, false);
  }
});

test("the budget notice goes to the step that uses the budget, under final-pass only", () => {
  const state = { ...startTurn(limits(2), 1), step: 3, counted: 1, ran: true };
  assert.equal(budgetSpentByStep(limits(2), state), true);
  assert.equal(budgetSpentByStep(limits(2), { ...state, ran: false }), false);
  assert.equal(budgetSpentByStep(limits(2, "requests"), { ...state, step: 2 }), true);
  assert.equal(budgetSpentByStep(limits(2, "requests", "prompt"), { ...state, step: 2 }), false);
  assert.equal(budgetSpentByStep(limits(null), state), false);
  assert.equal(budgetSpentByStep(limits(2), { ...state, phase: "final" }), false);
});

test("the steps-left text names the number", () => {
  assert.equal(stepsLeftText(3), "You have 3 tool calls left in this turn. Now write or save whatever must outlive the turn, then give your answer.");
});

/** The number of steps left that each step's result is told, given which steps ran a tool. */
function noticesOf(config, ran) {
  let state = startTurn(config, 1);
  return ran.map((didRun, index) => {
    state = { ...enterStep(config, state, index + 1).state, called: true, ran: didRun };
    const due = stepsLeftDue(config, state);
    if (due !== null) state = { ...state, noticed: true };
    return due;
  });
}

test("counting tool rounds, the step after which exactly that many steps remain is told how many", () => {
  assert.deepEqual(noticesOf(limits(5, "tool-rounds", "final-pass", 2), [true, false, true, true, true]), [null, null, null, 2, null]);
});

test("counting requests, every step counts toward the notice", () => {
  assert.deepEqual(noticesOf(limits(5, "requests", "final-pass", 2), [true, false, true, true]), [null, null, 2, null]);
  assert.deepEqual(noticesOf(limits(4, "requests", "prompt", 1), [true, true, true, true]), [null, null, 1, null]);
});

test("the notice is not sent without a limit, without a notice, or when the limit is not larger than the notice", () => {
  assert.deepEqual(noticesOf(limits(null, "tool-rounds", "final-pass", 2), [true, true, true]), [null, null, null]);
  assert.deepEqual(noticesOf(limits(3), [true, true, true]), [null, null, null]);
  assert.deepEqual(noticesOf(limits(2, "tool-rounds", "final-pass", 2), [true, true]), [null, null]);
  assert.deepEqual(noticesOf(limits(0, "requests", "final-pass", 1), [true]), [null]);
});

test("the notice is sent once per turn, and not during a final pass", () => {
  const config = limits(5, "tool-rounds", "final-pass", 2);
  const state = { ...startTurn(config, 1), step: 4, counted: 2, ran: true };
  assert.equal(stepsLeftDue(config, state), 2);
  assert.equal(stepsLeftDue(config, { ...state, noticed: true }), null);
  assert.equal(stepsLeftDue(config, { ...state, phase: "final" }), null);
  assert.equal(startTurn(config, 2).noticed, false);
});
