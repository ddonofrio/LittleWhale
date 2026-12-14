import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { planModeOf } from "./feature.mjs";
import {
  choicesOf, everyTurnText, foldPlanMode, handoverText, hasHeading, planFileName, readReview, restrictDecision, reviewQuestion, systemSection,
} from "./rules.mjs";

const FOLDER = "/work/site";
const WRITE = { paths: ["file_path"], readOnly: false };

test("the plan-mode feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile mounts nothing when no agent has plan mode, and the plugin with the options when one has", () => {
  const definition = { agents: [{ id: "lead", tools: [] }] };
  const none = feature.compile({ definition, options: { planMode: false }, optionsFor: () => ({ planMode: false }), paths: { environment: FOLDER } });
  assert.deepEqual(none, {});
  const options = { planMode: true, planModeEnforcement: "restrict", planReminder: "every-turn", planExitChoices: ["here", "bogus", "here", "refine"] };
  const out = feature.compile({ definition, options, optionsFor: () => options, paths: { environment: FOLDER }, declarations: () => ({}) });
  assert.equal(out.root[0].id, "littlewhale-plan-mode");
  assert.deepEqual(out.root[0].config.choices, ["here", "refine"]);
  assert.equal(out.root[0].config.planFolder, ".littlewhale/plans");
  assert.equal(out.root[0].config.enforcement, "restrict");
});

test("an agent's own planMode wins over the harness's", () => {
  const definition = { agentOptions: { coder: { "plan-mode": { planMode: true } } } };
  assert.equal(planModeOf(definition, { id: "coder" }, { "plan-mode": { planMode: false } }), true);
  assert.equal(planModeOf(definition, { id: "lead" }, { "plan-mode": { planMode: false } }), false);
  assert.equal(planModeOf({}, { id: "lead" }, {}), false);
});

test("a plan needs a # heading first", () => {
  assert.equal(hasHeading("# Add a page\n\n1. Do it."), true);
  assert.equal(hasHeading("  # Title"), true);
  assert.equal(hasHeading("## Title"), false);
  assert.equal(hasHeading("Plan: do it"), false);
  assert.equal(hasHeading(undefined), false);
});

test("a plan file is named by the time and its first heading in kebab case", () => {
  assert.equal(planFileName(1765000000000, "# Add a Contact Page!\n\nSteps"), "1765000000000-add-a-contact-page.md");
  assert.equal(planFileName(1, "no heading"), "1-plan.md");
});

test("the review offers the configured choices in Kilo Code's words, with the plan as detail", () => {
  const question = reviewQuestion("# P", ["new-session", "here", "refine"]);
  assert.equal(question.question, "Ready to implement?");
  assert.equal(question.detail, "# P");
  assert.deepEqual(question.options.map((option) => option.label), ["Start new session", "Continue here", "Keep refining"]);
  assert.deepEqual(choicesOf(["refine", "x", 3, "refine"]), ["refine"]);
  assert.deepEqual(choicesOf(undefined), []);
});

test("a review answer is a choice, the user's own words, or else keeps refining", () => {
  const choices = ["here", "refine"];
  assert.deepEqual(readReview([{ id: "plan-review", selected: ["Continue here"] }], choices), { choice: "here", text: null });
  assert.deepEqual(readReview([{ id: "plan-review", selected: [], custom: " Use tabs. " }], choices), { choice: "custom", text: "Use tabs." });
  assert.deepEqual(readReview([{ id: "plan-review", selected: ["Start new session"] }], choices), { choice: "refine", text: null });
  assert.deepEqual(readReview([], choices), { choice: "refine", text: null });
});

test("restrict lets reads, the plan tools, and writes inside the plan folder through, and refuses other writes", () => {
  const decide = (tool, args, declaration) => restrictDecision({ tool, args, declaration, folder: FOLDER, planFolder: ".littlewhale/plans" });
  assert.deepEqual(decide("read", { file_path: "/etc/hosts" }, { paths: ["file_path"], readOnly: true }), { allow: true });
  assert.deepEqual(decide("exit_plan_mode", { plan: "# P" }, undefined), { allow: true });
  assert.deepEqual(decide("write", { file_path: ".littlewhale/plans/p.md" }, WRITE), { allow: true });
  assert.deepEqual(decide("write", { file_path: `${FOLDER}/.littlewhale/plans/sub/p.md` }, WRITE), { allow: true });
  const refused = decide("write", { file_path: "index.html" }, WRITE);
  assert.equal(refused.allow, false);
  assert.equal(refused.reason, "write was refused: in plan mode this agent may only read, and write plan files in .littlewhale/plans. Explore with tools that read, and present the plan with exit_plan_mode.");
  assert.equal(decide("write", { file_path: ".littlewhale/plans/../x.md" }, WRITE).allow, false);
  assert.equal(decide("bash", { command: "ls" }, { paths: [], commands: ["command"] }).allow, false);
});

test("the guidance texts carry the plan folder and the saved file", () => {
  assert.match(systemSection(), /^The following instructions apply only while plan mode is active\.\n\nYou are in plan mode\./);
  assert.match(systemSection(), /Plan mode is active\. Follow the plan-mode instructions\.$/);
  assert.match(everyTurnText(".littlewhale/plans", null), /^<system-reminder>\n# Native Plan Mode/);
  assert.match(everyTurnText(".littlewhale/plans", null), /The plan is saved in \.littlewhale\/plans when you call exit_plan_mode\./);
  assert.match(everyTurnText(".littlewhale/plans", ".littlewhale/plans/1-p.md"), /The current saved plan file is \.littlewhale\/plans\/1-p\.md\./);
});

test("the handover names the plan file and lists the todos with Kilo Code's marks", () => {
  assert.equal(handoverText("p.md"), "Plan file: p.md\nRead this file first and treat it as the source of truth for implementation.");
  assert.match(handoverText("p.md", [{ content: "A", status: "completed" }, { content: "B", status: "pending" }]), /\n\n## Todo List\n\n- \[x\] A\n- \[ \] B$/);
});

test("the state folds the mode and the plan file from the records", () => {
  let state = { active: false, entered: false, file: null };
  state = foldPlanMode(state, { kind: "mode", active: true });
  state = foldPlanMode(state, { kind: "file", file: "f.md" });
  state = foldPlanMode(state, null);
  assert.deepEqual(state, { active: true, entered: true, file: "f.md" });
  assert.deepEqual(foldPlanMode(state, { kind: "mode", active: false }), { active: false, entered: true, file: "f.md" });
});
