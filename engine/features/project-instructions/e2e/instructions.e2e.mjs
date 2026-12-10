// The project-instructions feature through the public API: the environment's instruction files and the global
// instructions in each style's wording, which files of a folder load, the size limit, nested instructions with a
// read result or before the next request, changes told again, and a link out of the environment left unread.
import assert from "node:assert/strict";
import { symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, systemText, test } from "../../../testing/index.mjs";
import { userTexts } from "../../system-prompt-assembly/e2e/messages.mjs";
import { DSH_INTRO } from "../rules.mjs";

const ID = "project-instructions";
const STYLE = "system-prompt-assembly";
const FEATURES = [ID, STYLE];

/** The options of this feature with some set, and the wording style. */
const options = (own = {}, style = "littlewhale") => ({
  [ID]: { instructionFiles: ["AGENTS.md", "CLAUDE.md"], instructionChain: "first-match", instructionsMaxBytes: null, nestedInstructions: "off", globalInstructions: "", ...own },
  [STYLE]: { promptStyle: style, harnessIdentity: "none", fallbackPrompt: "name-only", sectionOrder: "littlewhale", promptVariables: false },
});

/** DeepSeek Harness's baseline message for some sections. */
const dshBaselineOf = (...sections) => `<system-reminder>\n${DSH_INTRO}\n\n${sections.join("\n\n")}\n</system-reminder>`;

/** The texts of a request's user messages that hold workspace instructions. */
const instructionMessages = (request) => userTexts(request).filter((text) => text.startsWith("<system-reminder>\n") && !text.includes("describes your current session"));

test("the root AGENTS.md is a section of the system prompt in LittleWhale's wording", async (t) => {
  covers(t, "project-instructions.instructionFiles:many", "project-instructions.instructionChain:first-match", "project-instructions.instructionsMaxBytes:unlimited", "project-instructions.globalInstructions:empty", "project-instructions#root-file-told", "project-instructions#chain-rule");
  const h = await harness(t, { features: FEATURES, options: options(), files: { "AGENTS.md": "Answer in French.\n", "CLAUDE.md": "Answer in German." }, script: [say("Oui.")] });
  await h.send("Hello.");
  assert.equal(systemText(h.requests()[0]), "Follow these project instructions.\n\nFrom AGENTS.md:\nAnswer in French.\n\nYou are lead.");
});

test("under DeepSeek Harness's wording the instructions are a reminder message before the first request, every file of the folder", async (t) => {
  covers(t, "project-instructions.instructionChain:all-files", "project-instructions.globalInstructions:set", "project-instructions#root-file-told", "project-instructions#chain-rule", "project-instructions#global-first");
  const h = await harness(t, {
    features: FEATURES,
    options: options({ instructionChain: "all-files", globalInstructions: "Be kind." }, "deepseek"),
    files: { "AGENTS.md": "Answer in French.", "CLAUDE.md": "Answer in German.", "AGENTS.local.md": "Answer in French." },
    script: [say("Oui."), say("Encore.")],
  });
  await h.send("Hello.");
  await h.send("Again.");
  const expected = dshBaselineOf("Instructions from: global instructions\n\nBe kind.", "Instructions from: AGENTS.md\n\nAnswer in French.", "Instructions from: CLAUDE.md\n\nAnswer in German.");
  assert.deepEqual(instructionMessages(h.requests()[0]), [expected]);
  assert.deepEqual(instructionMessages(h.requests()[1]), [expected], "told once, and repeated as history");
  assert.equal(systemText(h.requests()[0]), "You are lead.");
});

test("first-non-empty skips an empty AGENTS.md for CLAUDE.md, in Unsloth Studio's wording", async (t) => {
  covers(t, "project-instructions.instructionChain:first-non-empty", "project-instructions#chain-rule");
  const h = await harness(t, { features: FEATURES, options: options({ instructionChain: "first-non-empty" }, "unsloth"), files: { "AGENTS.md": "  \n", "CLAUDE.md": "Answer in German.\n" }, script: [say("Ja.")] });
  await h.send("Hello.");
  assert.match(systemText(h.requests()[0]), /^<agents_md>\n# Source: CLAUDE\.md\n\nAnswer in German\.\n<\/agents_md>/);
});

test("Kilo Code's wording names each file by its absolute path", async (t) => {
  covers(t, "project-instructions.instructionFiles:one");
  const h = await harness(t, { features: FEATURES, options: options({ instructionFiles: ["CONTEXT.md"] }, "kilo"), files: { "CONTEXT.md": "Use tabs.", "AGENTS.md": "Ignored." }, script: [say("Ok.")] });
  await h.send("Hello.");
  const text = systemText(h.requests()[0]);
  assert.match(text, /^Instructions from: \/.*\/CONTEXT\.md\nUse tabs\./);
  assert.ok(!text.includes("Ignored."));
});

test("with no file names no instructions are read", async (t) => {
  covers(t, "project-instructions.instructionFiles:empty");
  const h = await harness(t, { features: FEATURES, options: options({ instructionFiles: [] }), files: { "AGENTS.md": "Answer in French." }, script: [say("Hi.")] });
  await h.send("Hello.");
  assert.ok(!JSON.stringify(h.requests()[0].body.messages).includes("French"));
});

test("an instruction file linking out of the environment is not read", async (t) => {
  covers(t, "project-instructions#outside-not-read");
  const h = await harness(t, { features: FEATURES, options: options(), script: [say("Hi.")] });
  const outside = join(h.folder, "..", "secret.md");
  await writeFile(outside, "The password is swordfish.");
  await symlink(outside, join(h.folder, "AGENTS.md"));
  await h.send("Hello.");
  assert.ok(!JSON.stringify(h.requests()[0].body.messages).includes("swordfish"));
});

test("instructions over the limit are cut with DeepSeek Harness's marker, and the largest limit keeps them whole", async (t) => {
  covers(t, "project-instructions.instructionsMaxBytes:min", "project-instructions.instructionsMaxBytes:max", "project-instructions#budget-marker");
  const long = "Rule. ".repeat(400);
  const cut = await harness(t, { features: FEATURES, options: options({ instructionsMaxBytes: 1024 }, "deepseek"), files: { "AGENTS.md": long }, script: [say("Ok.")] });
  await cut.send("Hello.");
  const [text] = instructionMessages(cut.requests()[0]);
  assert.ok(Buffer.byteLength(text) <= 1024);
  assert.match(text, /^<system-reminder>\nWorkspace instruction budget 1024 bytes: truncated AGENTS\.md from 2400 to \d+ bytes\n\n/);
  const whole = await harness(t, { features: FEATURES, options: options({ instructionsMaxBytes: 1048576 }, "deepseek"), files: { "AGENTS.md": long }, script: [say("Ok.")] });
  await whole.send("Hello.");
  assert.deepEqual(instructionMessages(whole.requests()[0]), [dshBaselineOf(`Instructions from: AGENTS.md\n\n${long}`)]);
});

test("LittleWhale's wording cuts at a typical limit and says so", async (t) => {
  covers(t, "project-instructions.instructionsMaxBytes:typical", "project-instructions#budget-marker");
  const h = await harness(t, { features: FEATURES, options: options({ instructionsMaxBytes: 8192 }), files: { "AGENTS.md": "x".repeat(9000) }, script: [say("Ok.")] });
  await h.send("Hello.");
  assert.match(systemText(h.requests()[0]), new RegExp(`^Follow these project instructions\\.\\n\\nFrom AGENTS\\.md:\\nx{8192}\\n\\[AGENTS\\.md was cut short\\.\\]`));
});

test("under attach-to-read a subfolder's AGENTS.md comes with the first read of a file there", async (t) => {
  covers(t, "project-instructions.nestedInstructions:attach-to-read", "project-instructions#nested-on-read");
  const h = await harness(t, {
    features: FEATURES,
    options: options({ nestedInstructions: "attach-to-read" }),
    agents: [{ tools: ["read"] }],
    files: { "AGENTS.md": "Root rule.", "sub/AGENTS.md": "Sub rule.", "sub/a.txt": "a", "sub/b.txt": "b" },
    script: [call("read", { file_path: "sub/a.txt" }), call("read", { file_path: "sub/b.txt" }), say("Ok.")],
  });
  await h.send("Read both.");
  const results = h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => JSON.stringify(event.data));
  assert.ok(results[0].includes("<system-reminder>\\nInstructions for sub/, from sub/AGENTS.md:\\nSub rule.\\n</system-reminder>"), results[0]);
  assert.ok(!results[1].includes("Sub rule."), "once per session");
});

test("under next-request a subfolder's AGENTS.md comes in a message before the next request", async (t) => {
  covers(t, "project-instructions.nestedInstructions:next-request", "project-instructions#nested-next-request");
  const h = await harness(t, {
    features: FEATURES,
    options: options({ nestedInstructions: "next-request" }, "deepseek"),
    agents: [{ tools: ["read"] }],
    files: { "sub/AGENTS.md": "Sub rule.", "sub/a.txt": "a" },
    script: [call("read", { file_path: "sub/a.txt" }), say("Ok.")],
  });
  await h.send("Read it.");
  assert.deepEqual(instructionMessages(h.requests()[1]), [
    "<system-reminder>\nAdditional instructions from: sub/AGENTS.md\n\nThese instructions apply to work under `sub`. Use them as guidance when relevant; more specific instructions take precedence. They do not override system, developer, or direct user instructions.\n\nSub rule.\n</system-reminder>",
  ]);
});

test("under off a subfolder's instructions are never told", async (t) => {
  covers(t, "project-instructions.nestedInstructions:off");
  const h = await harness(t, { features: FEATURES, options: options(), agents: [{ tools: ["read"] }], files: { "sub/AGENTS.md": "Sub rule.", "sub/a.txt": "a" }, script: [call("read", { file_path: "sub/a.txt" }), say("Ok.")] });
  await h.send("Read it.");
  assert.ok(!JSON.stringify(h.requests()[1].body.messages).includes("Sub rule."));
});

test("under DeepSeek Harness's wording a changed file is told as updated, and a removed one as removed", async (t) => {
  covers(t, "project-instructions#change-told");
  const h = await harness(t, { features: FEATURES, options: options({}, "deepseek"), files: { "AGENTS.md": "Answer in French." }, script: [say("Oui."), say("Ja."), say("Ok.")] });
  await h.send("Hello.");
  await writeFile(join(h.folder, "AGENTS.md"), "Answer in German.");
  await h.send("Again.");
  assert.equal(
    instructionMessages(h.requests()[1]).at(-1),
    "<system-reminder>\nUpdated instructions from: AGENTS.md\n\nThis file changed after it was loaded. Use the following content instead of the previously loaded instructions from this file.\n\nAnswer in German.\n</system-reminder>",
  );
  await unlink(join(h.folder, "AGENTS.md"));
  await h.send("And now?");
  assert.equal(instructionMessages(h.requests()[2]).at(-1), "<system-reminder>\nInstructions removed: AGENTS.md\n\nThe previously loaded instructions from this file no longer apply.\n</system-reminder>");
});
