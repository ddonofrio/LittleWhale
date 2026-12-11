// The system-prompt-assembly feature through the public API: the identity a system prompt opens with, the agent's
// prompt as written or its fallback, Unsloth Studio's prompt variables, the order of the sections, and a system
// prompt that stays byte for byte the same until something in it changes.
import assert from "node:assert/strict";
import { call, covers, harness, say, systemText, test } from "../../../testing/index.mjs";
import { testClock, withClock } from "../../date-time/e2e/clock.mjs";
import assembly from "../feature.mjs";
import { userTexts } from "./messages.mjs";
import { DSH_IDENTITY, KILO_SOUL_FILE, kiloPromptFile, readKiloPrompt } from "../prompts.mjs";

const ID = "system-prompt-assembly";

/** The options of this feature with some set; the rest at the littlewhale preset's values. */
const options = (own = {}) => ({ [ID]: { promptStyle: "littlewhale", harnessIdentity: "none", fallbackPrompt: "name-only", sectionOrder: "littlewhale", promptVariables: false, ...own } });

/** DeepSeek Harness's guidance for the read tool, which its tool plugin adds to the system prompt. */
const READ_GUIDANCE = /^Use the read tool/m;

test("with harnessIdentity deepseek the system prompt opens with DeepSeek Harness's identity, the agent's own value over the harness's", async (t) => {
  covers(t, "system-prompt-assembly.harnessIdentity:deepseek", "system-prompt-assembly.harnessIdentity:per-agent", "system-prompt-assembly#identity-first");
  const h = await harness(t, { features: [ID], options: options(), agentOptions: { lead: { [ID]: { harnessIdentity: "deepseek" } } }, script: [say("Hi.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), `${DSH_IDENTITY}\n\nYou are lead.`);
});

test("with harnessIdentity none the system prompt starts with the agent's prompt, trimmed", async (t) => {
  covers(t, "system-prompt-assembly.harnessIdentity:none", "system-prompt-assembly#prompt-trimmed", "system-prompt-assembly#identity-first");
  const h = await harness(t, { features: [ID], options: options(), agents: [{ prompt: "\n  Be brief.\nAnswer in English.  \n" }], script: [say("Hi.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), "Be brief.\nAnswer in English.");
});

test("with harnessIdentity kilo-soul the system prompt opens with Kilo Code's soul", async (t) => {
  covers(t, "system-prompt-assembly.harnessIdentity:kilo-soul");
  const h = await harness(t, { features: [ID], options: options({ harnessIdentity: "kilo-soul", sectionOrder: "kilo" }), script: [say("Hi.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), `${readKiloPrompt(KILO_SOUL_FILE)}\n\nYou are lead.`);
});

test("an agent without a prompt is told its name under name-only", async (t) => {
  covers(t, "system-prompt-assembly.fallbackPrompt:name-only");
  const h = await harness(t, { features: [ID], options: options(), agents: [{ prompt: "   " }], script: [say("Hi.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), "You are Lead.");
});

test("an agent without a prompt gets DeepSeek Harness's persona naming its model, the agent's own value over the harness's", async (t) => {
  covers(t, "system-prompt-assembly.fallbackPrompt:deepseek-persona", "system-prompt-assembly.fallbackPrompt:per-agent");
  const h = await harness(t, { features: [ID], options: options(), agentOptions: { lead: { [ID]: { fallbackPrompt: "deepseek-persona" } } }, agents: [{ prompt: "" }], script: [say("Hi.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), "You are a coding agent powered by the lead model.");
});

test("an agent without a prompt gets Kilo Code's prompt for its model's family under per-model", async (t) => {
  covers(t, "system-prompt-assembly.fallbackPrompt:per-model");
  const h = await harness(t, { features: [ID], options: options({ fallbackPrompt: "per-model" }), agents: [{ id: "gemini-2", prompt: "" }], script: { "gemini-2": [say("Hi.")] } });
  await h.send("Hello.");
  assert.equal(systemText(h.requests("gemini-2")[0]), readKiloPrompt(kiloPromptFile("gemini-2")));
});

test("with promptVariables off a prompt reaches the model byte for byte", async (t) => {
  covers(t, "system-prompt-assembly.promptVariables:off", "system-prompt-assembly#braces-literal");
  const prompt = "Use {{foo}}, {{ $date }}, and {{model}} as written.";
  const h = await harness(t, { features: [ID], options: options(), agents: [{ prompt }], script: [say("Hi.")] });
  await h.send("Hello.");
  const text = systemText(h.requests()[0]);
  assert.equal(text, prompt);
  assert.ok(!text.includes("​"));
});

test("with promptVariables on {{$date}} becomes the date and an unknown variable stays", async (t) => {
  covers(t, "system-prompt-assembly.promptVariables:on", "system-prompt-assembly#variables-resolved");
  const clock = await testClock(t, "2026-12-10T08:00:00Z");
  const feature = withClock(assembly, clock.path, { timeZone: "UTC" });
  const h = await harness(t, { features: [feature], options: options({ promptVariables: true }), agents: [{ prompt: "Today is {{$date}} at {{$time}}; keep {{x}}." }], script: [say("Hi.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), "Today is 2026-12-10 at 08:00:00; keep {{x}}.");
});

test("steps with no change send the same system prompt and log one system message; a change logs one more", async (t) => {
  covers(t, "system-prompt-assembly#stable-across-steps", "system-prompt-assembly#one-update-per-change");
  const clock = await testClock(t, "2026-12-10T08:00:00Z");
  const feature = withClock(assembly, clock.path, { timeZone: "UTC" });
  const h = await harness(t, {
    features: [feature],
    options: options({ promptVariables: true }),
    agents: [{ prompt: "Today is {{$date}}.", tools: ["read"] }],
    files: { "a.txt": "a" },
    script: [call("read", { file_path: "a.txt" }), say("Read."), say("Again.")],
  });
  await h.send("Read a.txt.");
  const [first, second] = h.requests();
  assert.equal(systemText(second), systemText(first));
  const systemMessages = () => h.sessionEvents().filter((event) => event.type === "system/message");
  assert.equal(systemMessages().length, 1);
  await clock.set("2026-12-11T08:00:00Z");
  await h.send("And now?");
  assert.equal(systemMessages().length, 2);
  // The cached system message stays; the changed section follows the history as DeepSeek Harness's replacement.
  const third = h.requests()[2];
  assert.equal(systemText(third), systemText(first));
  assert.equal(userTexts(third).at(-2), "<system-reminder>\nThe following replaces the earlier instructions from deployment:persona-prefix.\n\nToday is 2026-12-11.\n</system-reminder>");
});

test("the sections take the order sectionOrder names, the agent's own value over the harness's", async (t) => {
  covers(t, "system-prompt-assembly.sectionOrder:littlewhale", "system-prompt-assembly.sectionOrder:deepseek", "system-prompt-assembly.sectionOrder:per-agent", "system-prompt-assembly#section-order");
  const open = (own, agentOwn) =>
    harness(t, {
      features: [ID],
      options: options({ harnessIdentity: "deepseek", ...own }),
      ...(agentOwn ? { agentOptions: { lead: { [ID]: agentOwn } } } : {}),
      agents: [{ prompt: "Agent prompt.", tools: ["read"] }],
      script: [say("Hi.")],
    });
  const last = await open({ sectionOrder: "deepseek" }, { sectionOrder: "littlewhale" });
  await last.send("Hello.");
  const lw = systemText(last.requests()[0]).split("\n\n");
  assert.equal(lw[0], DSH_IDENTITY);
  assert.match(lw[1], READ_GUIDANCE);
  assert.equal(lw.at(-1), "Agent prompt.");
  const dsh = await open({ sectionOrder: "deepseek" });
  await dsh.send("Hello.");
  const ds = systemText(dsh.requests()[0]).split("\n\n");
  assert.deepEqual(ds.slice(0, 2), [DSH_IDENTITY, "Agent prompt."]);
  assert.match(ds[2], READ_GUIDANCE);
});

test("under kilo the agent's prompt follows the identity; under unsloth it follows the instructions and precedes tool guidance", async (t) => {
  covers(t, "system-prompt-assembly.sectionOrder:kilo", "system-prompt-assembly.sectionOrder:unsloth", "system-prompt-assembly#section-order");
  const open = (sectionOrder, harnessIdentity) =>
    harness(t, {
      features: [ID, "project-instructions"],
      options: {
        ...options({ harnessIdentity, sectionOrder, promptStyle: "kilo" }),
        "project-instructions": { instructionFiles: ["AGENTS.md"], instructionChain: "first-match", instructionsMaxBytes: null, nestedInstructions: "off", globalInstructions: "" },
      },
      agents: [{ prompt: "Agent prompt.", tools: ["read"] }],
      files: { "AGENTS.md": "Project rule." },
      script: [say("Hi.")],
    });
  const kilo = await open("kilo", "deepseek");
  await kilo.send("Hello.");
  const ks = systemText(kilo.requests()[0]).split("\n\n");
  assert.deepEqual(ks.slice(0, 2), [DSH_IDENTITY, "Agent prompt."]);
  assert.match(ks[2], /^Instructions from: .*AGENTS\.md\nProject rule\.$/);
  assert.match(ks[3], READ_GUIDANCE);
  const unsloth = await open("unsloth", "none");
  await unsloth.send("Hello.");
  const us = systemText(unsloth.requests()[0]).split("\n\n");
  assert.match(us[0], /^Instructions from: .*AGENTS\.md\nProject rule\.$/);
  assert.equal(us[1], "Agent prompt.");
  assert.match(us[2], READ_GUIDANCE);
});

test("promptStyle sets the wording of the other prompt features, the agent's own value over the harness's", async (t) => {
  covers(t, "system-prompt-assembly.promptStyle:littlewhale", "system-prompt-assembly.promptStyle:deepseek", "system-prompt-assembly.promptStyle:kilo", "system-prompt-assembly.promptStyle:unsloth", "system-prompt-assembly.promptStyle:per-agent");
  const instructions = { "project-instructions": { instructionFiles: ["AGENTS.md"], instructionChain: "first-match", instructionsMaxBytes: null, nestedInstructions: "off", globalInstructions: "" } };
  const open = (promptStyle, agentStyle) =>
    harness(t, {
      features: [ID, "project-instructions"],
      options: { ...options({ promptStyle }), ...instructions },
      ...(agentStyle ? { agentOptions: { lead: { [ID]: { promptStyle: agentStyle } } } } : {}),
      files: { "AGENTS.md": "Project rule." },
      script: [say("Hi.")],
    });
  const expected = {
    littlewhale: (text) => assert.ok(text.startsWith("Follow these project instructions.\n\nFrom AGENTS.md:\nProject rule.")),
    kilo: (text) => assert.match(text, /^Instructions from: \/.*AGENTS\.md\nProject rule\./),
    unsloth: (text) => assert.ok(text.startsWith("<agents_md>\n# Source: AGENTS.md\n\nProject rule.\n</agents_md>")),
    deepseek: (text, request) => {
      assert.equal(text, "You are lead.");
      assert.ok(JSON.stringify(request.body.messages).includes("Instructions from: AGENTS.md\\n\\nProject rule."));
    },
  };
  for (const [style, check] of Object.entries(expected)) {
    const h = await open(style === "littlewhale" ? "deepseek" : style, style === "littlewhale" ? "littlewhale" : undefined);
    await h.send("Hello.");
    check(systemText(h.requests()[0]), h.requests()[0]);
  }
});
