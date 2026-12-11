// The conversation-reminders feature through the public API: set_model moves a session to another model, and the
// next request holds a reminder naming the agent with both models and what it may do, in Kilo Code's words or
// LittleWhale's; steps without a switch get none.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { userTexts } from "../../system-prompt-assembly/e2e/messages.mjs";
import { KILO_READONLY, KILO_WRITABLE, LITTLEWHALE_READONLY } from "../texts.mjs";

const ID = "conversation-reminders";
const FEATURES = ["agent-definition", "subagents", "agent-messaging", ID, "system-prompt-assembly"];

/** A lead that can move to the model "big" and back, with some tools more, in a style. */
function switching(t, { style = "littlewhale", tools = [], on = true, script }) {
  return harness(t, {
    features: FEATURES,
    agents: [{ tools: ["set_model", ...tools], models: [{ providerId: "scripted", modelId: "lead" }, { providerId: "scripted", modelId: "big" }] }, { id: "big" }],
    options: { [ID]: { agentSwitchReminder: on }, "system-prompt-assembly": { promptStyle: style } },
    script,
  });
}

/** The reminders in a request's user messages. */
const reminders = (request) => userTexts(request).filter((text) => text.includes("<system-reminder>\n") && /active agent has changed|You are now/.test(text));

test("after set_model the next request reminds the model in LittleWhale's words that it is the agent on another model", async (t) => {
  covers(t, "conversation-reminders.agentSwitchReminder:on", "conversation-reminders#switch-reminded", "conversation-reminders#readonly-line", "conversation-reminders#no-switch-no-reminder");
  const h = await switching(t, { script: { lead: [say("Hi."), call("set_model", { model: "big" })], big: [say("Big."), say("Again.")] } });
  await h.send("Hello.");
  assert.deepEqual(reminders(h.requests("lead")[0]), [], "the first step only records");
  await h.send("Switch.");
  const after = h.requests("big")[0];
  assert.deepEqual(reminders(after), [`<system-reminder>\nYou are now Lead (big). Earlier replies came from Lead (lead); they show its work, not what you can do. ${LITTLEWHALE_READONLY}\n</system-reminder>`]);
  await h.send("More.");
  assert.equal(reminders(h.requests("big")[1]).length, 1, "no new reminder without a switch");
});

test("a second switch adds Kilo Code's reminder again, which supersedes the first", async (t) => {
  covers(t, "conversation-reminders#second-switch");
  const h = await switching(t, { style: "kilo", tools: ["write"], script: { lead: [call("set_model", { model: "big" }), say("Back.")], big: [call("set_model", { model: "lead" })] } });
  await h.send("Switch twice.");
  const last = h.requests("lead").at(-1);
  assert.deepEqual(reminders(last), [
    `<system-reminder>\nThe active agent has changed from Lead (lead) to Lead (big).\nThis supersedes earlier agent-switch reminders. Your instructions and permissions are those of the Lead (big) agent as given in the current system prompt; earlier turns reflect the previous agent, not your current capabilities.\n${KILO_WRITABLE}\n</system-reminder>`,
    `<system-reminder>\nThe active agent has changed from Lead (big) to Lead (lead).\nThis supersedes earlier agent-switch reminders. Your instructions and permissions are those of the Lead (lead) agent as given in the current system prompt; earlier turns reflect the previous agent, not your current capabilities.\n${KILO_WRITABLE}\n</system-reminder>`,
  ]);
  assert.ok(!JSON.stringify(last.body.messages).includes(KILO_READONLY));
});

test("with the reminder off a switch is not reminded", async (t) => {
  covers(t, "conversation-reminders.agentSwitchReminder:off");
  const h = await switching(t, { on: false, script: { lead: [call("set_model", { model: "big" })], big: [say("Big.")] } });
  await h.send("Switch.");
  assert.deepEqual(reminders(h.requests("big")[0]), []);
});
