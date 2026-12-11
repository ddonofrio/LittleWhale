// The plan-mode feature through the public API, on the scripted model: the client turns plan mode on with the
// `plan-mode` command; the guidance reaches the model where planReminder says; restrict refuses writes outside the
// plan folder; exit_plan_mode saves the plan, asks the review, and ends the turn; each answer decides what the next
// turn starts with; and the mode survives a resume.
import assert from "node:assert/strict";
import { call, covers, harness, lastUserText, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { ENTERED_TEXT, IMPLEMENT_TEXT, REFINE_TEXT } from "../rules.mjs";

const PLAN = "# Add a contact page\n\n1. Write contact.html.";

/** Every user message text of a request, joined. */
function userTexts(request) {
  return request.body.messages.filter((message) => message.role === "user").map((message) => (typeof message.content === "string" ? message.content : message.content.map((part) => part.text ?? "").join(""))).join("\n");
}

/**
 * Open a node whose lead has plan mode, greet it once so its session exists, and turn plan mode on. The lead's
 * script starts with the greeting's answer.
 */
async function inPlanMode(t, { options = {}, script, tools = ["exit_plan_mode", "read", "write"], answer, client = { questions: true }, ...rest } = {}) {
  const h = await harness(t, {
    features: ["plan-mode"],
    agents: [{ tools }],
    options: { "plan-mode": { planMode: true, ...options } },
    client,
    answer,
    script: [say("Hello."), ...script],
    ...rest,
  });
  await h.send("Hello.");
  const result = await h.node.command("plan-mode", { session: h.node.session, active: true });
  assert.deepEqual(result, { session: h.node.session, active: true, text: "Plan mode on." });
  return h;
}

/** Wait until the lead's log holds `count` ended turns. */
function turnsEnded(h, count) {
  return h.seen("session", (event) => event.session === h.node.session && event.event.type === "turn/end" && h.sessionEvents().filter((item) => item.type === "turn/end").length >= count);
}

test("the plan-mode command turns plan mode on, and the next step carries the switch notice", async (t) => {
  covers(t, "plan-mode#enter-command", "plan-mode.planMode:on");
  const h = await inPlanMode(t, { script: [say("Planning.")] });
  await h.send("Plan a contact page.");
  assert.match(userTexts(h.requests()[1]), new RegExp(ENTERED_TEXT));
});

test("with system-section, the plan guidance is in the system prompt while plan mode is on, and retired after", async (t) => {
  covers(t, "plan-mode#system-section", "plan-mode.planReminder:system-section");
  const h = await inPlanMode(t, { options: { planReminder: "system-section" }, script: [say("Planning."), say("Done.")] });
  await h.send("Plan a contact page.");
  // DeepSeek Harness keeps the system prompt's prefix: a section that appears later reaches the model as a
  // system reminder after the conversation so far, and one that goes is retired the same way.
  assert.doesNotMatch(userTexts(h.requests()[0]) + systemText(h.requests()[0]), /You are in plan mode/);
  assert.match(userTexts(h.requests()[1]), /<system-reminder>\nThe following instructions apply only while plan mode is active\.\n\nYou are in plan mode\./);
  assert.doesNotMatch(userTexts(h.requests()[1]), /# Native Plan Mode/);
  await h.node.command("plan-mode", { session: h.node.session, active: false });
  await h.send("Go on.");
  assert.match(lastUserText(h.requests()[2]) + userTexts(h.requests()[2]), /Plan mode is inactive\. The plan-mode instructions no longer apply\./);
});

test("with every-turn, each turn in plan mode starts with Kilo Code's plan prompt, held in the session log", async (t) => {
  covers(t, "plan-mode#every-turn", "plan-mode.planReminder:every-turn");
  const h = await inPlanMode(t, { options: { planReminder: "every-turn" }, script: [call("read", { file_path: "a.txt" }), say("Read."), say("Again.")], files: { "a.txt": "a" } });
  await h.send("Plan a contact page.");
  await h.send("Keep going.");
  const [, first, second, third] = h.requests();
  const reminders = (request) => userTexts(request).split("# Native Plan Mode").length - 1;
  assert.match(lastUserText(first), /# Native Plan Mode/);
  assert.equal(reminders(second), 1, "a later step of the same turn has no reminder of its own");
  assert.equal(reminders(third), 2);
  assert.match(lastUserText(third), /# Native Plan Mode/);
  const logged = h.sessionEvents().filter((event) => event.type === "user/message" && JSON.stringify(event.data).includes("# Native Plan Mode"));
  assert.equal(logged.length, 2);
});

test("with restrict, a write outside the plan folder is refused with a reason naming the folder", async (t) => {
  covers(t, "plan-mode#restrict-outside", "plan-mode.planModeEnforcement:restrict");
  const h = await inPlanMode(t, { options: { planModeEnforcement: "restrict" }, script: [call("write", { file_path: "index.html", content: "x" }), say("Refused.")] });
  await h.send("Plan a contact page.");
  assert.equal(h.lastToolResult().error, true);
  assert.match(h.lastToolResult().text, /write was refused: in plan mode this agent may only read, and write plan files in \.littlewhale\/plans\./);
  assert.equal((await h.files())["index.html"], undefined);
});

test("with restrict, a read anywhere and a write inside the plan folder run", async (t) => {
  covers(t, "plan-mode#restrict-inside");
  const h = await inPlanMode(t, {
    options: { planModeEnforcement: "restrict" },
    files: { "a.txt": "alpha" },
    script: [call("read", { file_path: "a.txt" }), call("write", { file_path: ".littlewhale/plans/notes.md", content: "# Notes\n" }), say("Done.")],
  });
  await h.send("Plan a contact page.");
  const [read, write] = toolResults(h.requests().at(-1)).map((result) => result.text);
  assert.match(read, /alpha/);
  assert.doesNotMatch(write, /refused/);
  assert.equal((await h.files())[".littlewhale/plans/notes.md"], "# Notes\n");
});

test("with advice, a write in plan mode runs", async (t) => {
  covers(t, "plan-mode#advice-allows", "plan-mode.planModeEnforcement:advice");
  const h = await inPlanMode(t, { options: { planModeEnforcement: "advice" }, script: [call("write", { file_path: "index.html", content: "x" }), say("Written.")] });
  await h.send("Plan a contact page.");
  assert.equal((await h.files())["index.html"], "x");
});

test("exit_plan_mode without a leading heading fails with a reason, and no review is asked", async (t) => {
  covers(t, "plan-mode#heading-required", "tool.exit_plan_mode:invalid-arguments");
  const h = await inPlanMode(t, { answer: () => undefined, script: [call("exit_plan_mode", { plan: "Write contact.html." }), say("I will add a heading.")] });
  await h.send("Plan a contact page.");
  assert.equal(h.lastToolResult().error, true);
  assert.match(h.lastToolResult().text, /exit_plan_mode requires a non-empty markdown plan starting with a # heading/);
  assert.equal(h.eventsOf("interaction").length, 0);
});

test("exit_plan_mode outside plan mode fails with a reason", async (t) => {
  covers(t, "plan-mode#not-in-plan-mode", "tool.exit_plan_mode:failure");
  const h = await harness(t, {
    features: ["plan-mode"],
    agents: [{ tools: ["exit_plan_mode"] }],
    options: { "plan-mode": { planMode: true } },
    client: { questions: true },
    script: [call("exit_plan_mode", { plan: PLAN }), say("Not in plan mode.")],
  });
  await h.send("Present a plan.");
  assert.equal(h.lastToolResult().error, true);
  assert.match(h.lastToolResult().text, /exit_plan_mode is only available in plan mode/);
});

test("exit_plan_mode saves the plan, asks one question with the configured answers, and ends the turn", async (t) => {
  covers(t, "plan-mode#exit-ends-turn", "plan-mode.planExitChoices:many", "tool.exit_plan_mode:valid");
  let question;
  const h = await inPlanMode(t, {
    options: { planExitChoices: ["new-session", "here", "refine"] },
    answer: (request) => {
      question = request.questions[0];
      return { cancelled: true };
    },
    script: [call("exit_plan_mode", { plan: PLAN }), say("Never asked for.")],
  });
  await h.send("Plan a contact page.");
  assert.equal(h.requests().length, 2, "no request follows exit_plan_mode in its turn");
  assert.equal(question.question, "Ready to implement?");
  assert.deepEqual(question.options.map((option) => option.label), ["Start new session", "Continue here", "Keep refining"]);
  const files = await h.files();
  const saved = Object.keys(files).find((path) => /^\.littlewhale\/plans\/\d+-add-a-contact-page\.md$/.test(path));
  assert.ok(saved, `the plan is saved: ${Object.keys(files).join(", ")}`);
  assert.equal(files[saved], `${PLAN}\n`);
});

test("answered here, plan mode ends and the next turn starts with Kilo Code's request to implement", async (t) => {
  covers(t, "plan-mode#answer-here", "plan-mode.planExitChoices:one");
  const h = await inPlanMode(t, {
    options: { planExitChoices: ["here"], planModeEnforcement: "restrict" },
    answer: () => ({ answers: [{ id: "plan-review", selected: ["Continue here"] }] }),
    script: [call("exit_plan_mode", { plan: PLAN }), call("write", { file_path: "contact.html", content: "<h1>Contact</h1>" }), say("Implemented.")],
  });
  await h.send("Plan a contact page.");
  await turnsEnded(h, 3);
  assert.match(toolResults(h.requests()[2]).at(0)?.text ?? userTexts(h.requests()[2]), /Plan approved/);
  assert.ok(userTexts(h.requests()[2]).includes(IMPLEMENT_TEXT));
  assert.equal((await h.files())["contact.html"], "<h1>Contact</h1>", "out of plan mode, restrict no longer applies");
});

test("answered new-session, the client receives the handover and the session stays in plan mode", async (t) => {
  covers(t, "plan-mode#answer-new-session");
  const h = await inPlanMode(t, {
    options: { planExitChoices: ["new-session", "here"] },
    answer: () => ({ answers: [{ id: "plan-review", selected: ["Start new session"] }] }),
    script: [call("exit_plan_mode", { plan: PLAN }), call("write", { file_path: "contact.html", content: "x" }), say("Still planning.")],
  });
  await h.send("Plan a contact page.");
  const handover = await h.seen("feature", (event) => event.name === "plan-handover");
  assert.equal(handover.data.session, h.node.session);
  assert.match(handover.data.text, /^Plan file: \.littlewhale\/plans\/\d+-add-a-contact-page\.md\nRead this file first/);
  assert.match(h.lastToolResult().text, /^Plan is ready at \.littlewhale\/plans\/\d+-add-a-contact-page\.md\. Ending planning turn\.$/);
  await h.send("Write it.");
  assert.match(h.lastToolResult().text, /was refused: in plan mode/);
});

test("answered refine, plan mode stays on and the next turn starts with Kilo Code's request to keep refining", async (t) => {
  covers(t, "plan-mode#answer-refine");
  const h = await inPlanMode(t, {
    answer: () => ({ answers: [{ id: "plan-review", selected: ["Keep refining"] }] }),
    script: [call("exit_plan_mode", { plan: PLAN }), say("Refining.")],
  });
  await h.send("Plan a contact page.");
  await turnsEnded(h, 3);
  assert.ok(userTexts(h.requests()[2]).includes(REFINE_TEXT));
});

test("answered in the user's own words, plan mode stays on and the next turn starts with them", async (t) => {
  covers(t, "plan-mode#answer-own-words");
  const h = await inPlanMode(t, {
    answer: () => ({ answers: [{ id: "plan-review", selected: [], custom: "Put the form at the top." }] }),
    script: [call("exit_plan_mode", { plan: PLAN }), call("write", { file_path: "x.html", content: "x" }), say("Revised.")],
  });
  await h.send("Plan a contact page.");
  await turnsEnded(h, 3);
  assert.match(userTexts(h.requests()[2]), /Put the form at the top\./);
  assert.match(toolResults(h.requests()[3]).at(-1).text, /was refused: in plan mode/);
});

test("a dismissed review ends the turn, and plan mode stays on", async (t) => {
  covers(t, "plan-mode#dismissed");
  const h = await inPlanMode(t, { answer: () => ({ cancelled: true }), script: [call("exit_plan_mode", { plan: PLAN }), call("write", { file_path: "x.html", content: "x" }), say("Still planning.")] });
  await h.send("Plan a contact page.");
  assert.equal(h.lastToolResult().text, "The user dismissed the plan review to reply in their own words; plan mode remains active.");
  assert.equal(h.requests().length, 2);
  await h.send("Write it anyway.");
  assert.match(h.lastToolResult().text, /was refused: in plan mode/);
});

test("with no review answers configured, the plan is approved as presented", async (t) => {
  covers(t, "plan-mode.planExitChoices:empty");
  const h = await inPlanMode(t, { options: { planExitChoices: [] }, script: [call("exit_plan_mode", { plan: PLAN }), say("Implementing.")] });
  await h.send("Plan a contact page.");
  await turnsEnded(h, 3);
  assert.equal(h.eventsOf("interaction").length, 0);
  assert.ok(userTexts(h.requests()[2]).includes(IMPLEMENT_TEXT));
});

test("when nobody can answer the review, exit_plan_mode fails with DeepSeek Harness's sentence", async (t) => {
  covers(t, "plan-mode#no-reviewer");
  // The critic is a root agent of its own, which the node's client does not follow, so nobody answers it.
  const h = await harness(t, {
    features: ["plan-mode", "agent-definition"],
    agents: [{}, { id: "critic", tools: ["exit_plan_mode"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    options: { "agent-definition": { startAgents: "all-marked" }, "plan-mode": { planMode: true } },
    client: { questions: true },
    answer: () => ({ answers: [] }),
    script: { lead: [say("Started.")], critic: [say("Ready."), call("exit_plan_mode", { plan: PLAN }), say("Nobody reviews.")] },
  });
  await h.send("Start.");
  await h.requested(1, "critic");
  const critic = (await h.node.agents()).find((agent) => agent.agentId === "critic");
  await h.seen("session", (event) => event.session === critic.session && event.event.type === "turn/end");
  await h.node.command("plan-mode", { session: critic.session, active: true, text: "Present your plan." });
  await h.requested(3, "critic");
  assert.match(toolResults(h.requests("critic")[2]).at(-1).text, /no user-questions channel is available to review the plan/);
});

test("without a client that answers questions, exit_plan_mode is not offered, and a note says so", async (t) => {
  covers(t, "tool.exit_plan_mode:unavailable", "plan-mode.planMode:off");
  const h = await harness(t, { features: ["plan-mode"], agents: [{ tools: ["exit_plan_mode"] }], options: { "plan-mode": { planMode: true } }, script: [say("Hi.")] });
  assert.deepEqual(h.node.notes, ["The tool exit_plan_mode is not offered to Lead: it needs a client that answers questions, and this node's client does not."]);
  const off = await harness(t, { features: ["plan-mode"], agents: [{ tools: ["exit_plan_mode"] }], options: { "plan-mode": { planMode: false } }, client: { questions: true }, script: [say("Hi.")] });
  assert.deepEqual(off.node.notes, ["The tool exit_plan_mode is not offered to Lead: the harness does not give it plan mode (planMode is off)."]);
  await off.send("Hi.");
  await assert.rejects(off.node.command("plan-mode", { session: off.node.session, active: true }), /No feature of this node offers the command "plan-mode"/);
});

test("a session continued in a new node is still in plan mode", async (t) => {
  covers(t, "plan-mode#survives-resume");
  const h = await inPlanMode(t, { script: [say("Planning."), call("write", { file_path: "x.html", content: "x" }), say("Refused.")] });
  await h.send("Plan a contact page.");
  const session = h.node.session;
  await h.node.close();
  h.node = await h.open({ session });
  await h.send("Write x.html.");
  assert.match(h.lastToolResult().text, /was refused: in plan mode/);
});

test("two agents of one harness differ in plan mode: only the one with it is offered exit_plan_mode", async (t) => {
  covers(t, "plan-mode.planMode:per-agent");
  const h = await harness(t, {
    features: ["plan-mode"],
    agents: [{ tools: ["exit_plan_mode"] }, { id: "helper", tools: ["exit_plan_mode"] }],
    options: { "plan-mode": { planMode: true } },
    agentOptions: { helper: { "plan-mode": { planMode: false } } },
    client: { questions: true },
    script: [say("Hi.")],
  });
  assert.deepEqual(h.node.notes, ["The tool exit_plan_mode is not offered to Helper: the harness does not give it plan mode (planMode is off)."]);
  await h.send("Hi.");
  assert.deepEqual(toolNames(h.requests()[0]), ["exit_plan_mode"]);
});

test("an agent whose sessions would start in plan mode is refused when the node opens: it is not implemented yet", async (t) => {
  covers(t, "plan-mode.planModeAtStart:on", "plan-mode.planModeAtStart:per-agent");
  await assert.rejects(
    harness(t, {
      features: ["plan-mode"],
      agents: [{ tools: ["exit_plan_mode"] }, { id: "helper", tools: ["exit_plan_mode"] }],
      options: { "plan-mode": { planMode: true } },
      agentOptions: { helper: { "plan-mode": { planModeAtStart: true } } },
      client: { questions: true },
      script: [say("Hi.")],
    }),
    { message: /planModeAtStart is not implemented yet/ },
  );
  covers(t, "plan-mode.planModeAtStart:off");
  const h = await harness(t, { features: ["plan-mode"], agents: [{ tools: ["exit_plan_mode"] }], options: { "plan-mode": { planMode: true, planModeAtStart: false } }, client: { questions: true }, script: [say("Hi.")] });
  await h.send("Hi.");
  assert.deepEqual(toolNames(h.requests()[0]), ["exit_plan_mode"]);
});
