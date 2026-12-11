// The environment-context feature through the public API: the runtime context naming the environment folder and
// whether approvals are answered, Kilo Code's <env> block, the reference folders, and Kilo Code's per-message
// details on each user message.
import assert from "node:assert/strict";
import { call, covers, harness, say, systemText, test } from "../../../testing/index.mjs";
import { userParts, userTexts } from "../../system-prompt-assembly/e2e/messages.mjs";
import { testClock, withClock } from "../../date-time/e2e/clock.mjs";
import environmentContext from "../feature.mjs";
import { DSH_APPROVAL_ASK, DSH_APPROVAL_NONE, LITTLEWHALE_APPROVAL_ASK, LITTLEWHALE_APPROVAL_NONE } from "../texts.mjs";

const ID = "environment-context";
const STYLE = "system-prompt-assembly";

/** The options of this feature with some set, and the wording style. */
const options = (own = {}, style = "littlewhale") => ({
  [ID]: { environmentBlock: "runtime-context", perMessageDetails: false, references: [], ...own },
  [STYLE]: { promptStyle: style, harnessIdentity: "none", fallbackPrompt: "name-only", sectionOrder: "littlewhale", promptVariables: false },
});

/** The runtime-context message of a request: the user message DeepSeek Harness writes about the session. */
const runtimeContext = (request) => userTexts(request).find((text) => text.startsWith("<system-reminder>\nThe following information describes your current session:"));

/** The environment folder as the runtime names it: the working directory of its first runtime context. */
const folderOf = (request) => JSON.parse(/Current working directory: (".*")\./.exec(runtimeContext(request))[1]);

test("under runtime-context the session context names the folder as the only place to work and says approvals are refused", async (t) => {
  covers(t, "environment-context.environmentBlock:runtime-context", "environment-context#folder-in-context", "environment-context#approval-truth", "environment-context#context-once");
  const h = await harness(t, { features: [ID, STYLE], options: options(), agents: [{ tools: ["read"] }], files: { "a.txt": "a" }, script: [call("read", { file_path: "a.txt" }), say("Done.")] });
  await h.send("Read a.txt.");
  const [first, second] = h.requests();
  const folder = folderOf(first);
  assert.equal(
    runtimeContext(first),
    `<system-reminder>\nThe following information describes your current session:\n\nCurrent working directory: ${JSON.stringify(folder)}.\n\nEnvironment folder: ${JSON.stringify(folder)}. Read and write files only inside it.\n\n${LITTLEWHALE_APPROVAL_NONE}\n</system-reminder>`,
  );
  assert.equal(userTexts(second).filter((text) => text.includes("describes your current session")).length, 1, "the next step sends no new context");
  assert.equal(systemText(second), systemText(first));
});

test("with a client answering approvals the context says the user is asked; DeepSeek Harness's words under its style", async (t) => {
  covers(t, "environment-context#approval-truth");
  const lw = await harness(t, { features: [ID, STYLE], options: options(), client: { approvals: true }, script: [say("Hi.")] });
  await lw.send("Hello.");
  assert.ok(runtimeContext(lw.requests()[0]).includes(LITTLEWHALE_APPROVAL_ASK));
  const ds = await harness(t, { features: [ID, STYLE], options: options({}, "deepseek"), client: { approvals: true }, script: [say("Hi.")] });
  await ds.send("Hello.");
  const text = runtimeContext(ds.requests()[0]);
  const folder = folderOf(ds.requests()[0]);
  assert.ok(text.includes(`Current DSH file policy: workspace-write. Any available operation enforced by the DSH file sandbox may modify files under the session workspace: ${JSON.stringify(folder)}.`));
  assert.ok(text.includes(DSH_APPROVAL_ASK));
  const none = await harness(t, { features: [ID, STYLE], options: options({}, "deepseek"), script: [say("Hi.")] });
  await none.send("Hello.");
  assert.ok(runtimeContext(none.requests()[0]).includes(DSH_APPROVAL_NONE));
});

test("under system-env the system prompt holds Kilo Code's <env> block, with the git line true to the folder", async (t) => {
  covers(t, "environment-context.environmentBlock:system-env", "environment-context.environmentBlock:per-agent", "environment-context#git-line");
  const open = (files) => harness(t, { features: [ID, STYLE], options: options({ environmentBlock: "off" }), agentOptions: { lead: { [ID]: { environmentBlock: "system-env" } } }, files, script: [say("Hi.")] });
  const plain = await open({});
  await plain.send("Hello.");
  const folder = folderOf(plain.requests()[0]);
  assert.equal(
    systemText(plain.requests()[0]),
    `You are powered by the model named lead. The exact model ID is scripted/lead\nHere is some useful information about the environment you are running in:\n<env>\n  Environment folder (the only place to read and write files): ${folder}\n  Is directory a git repo: no\n  Platform: ${process.platform}\n</env>\n\nYou are lead.`,
  );
  assert.ok(!runtimeContext(plain.requests()[0]).includes("Environment folder"), "no runtime context of its own");
  const git = await open({ ".git/HEAD": "ref: refs/heads/main\n" });
  await git.send("Hello.");
  assert.match(systemText(git.requests()[0]), /Is directory a git repo: yes/);
});

test("under off the agent gets only the working directory the runtime always sends", async (t) => {
  covers(t, "environment-context.environmentBlock:off", "environment-context.references:empty");
  const h = await harness(t, { features: [ID, STYLE], options: options({ environmentBlock: "off" }), script: [say("Hi.")] });
  await h.send("Hello.");
  const folder = folderOf(h.requests()[0]);
  assert.equal(runtimeContext(h.requests()[0]), `<system-reminder>\nThe following information describes your current session:\n\nCurrent working directory: ${JSON.stringify(folder)}.\n</system-reminder>`);
  assert.equal(systemText(h.requests()[0]), "You are lead.");
});

test("per-message details close each user message, are logged with it, and repeat byte for byte", async (t) => {
  covers(t, "environment-context.perMessageDetails:on", "environment-context.perMessageDetails:per-agent", "environment-context#details-close-messages", "environment-context#details-logged");
  const clock = await testClock(t, "2026-12-10T08:00:00.123Z");
  const feature = withClock(environmentContext, clock.path);
  const h = await harness(t, { features: [feature, STYLE], options: options({ environmentBlock: "off" }), agentOptions: { lead: { [ID]: { perMessageDetails: true } } }, script: [say("One."), say("Two.")] });
  await h.send("Hello.");
  await clock.set("2026-12-10T08:05:00Z");
  await h.send("Again.");
  const [first, second] = h.requests();
  const folder = folderOf(first);
  const details = (time) => `\n\n<environment_details>\nMessage time: ${time}\nWorking directory: ${folder}\nWorkspace root folder: ${folder}\n</environment_details>`;
  assert.deepEqual(userParts(first)[0], ["Hello.", details("2026-12-10T08:00:00Z")]);
  assert.deepEqual(userParts(second)[0], userParts(first)[0], "the earlier message is repeated as sent");
  assert.deepEqual(userParts(second).at(-1), ["Again.", details("2026-12-10T08:05:00Z")]);
  const logged = h.sessionEvents().filter((event) => event.type === "user/message" && event.data?.source?.kind === "user");
  assert.ok(JSON.stringify(logged[0].data).includes("<environment_details>"), "the session log holds the details");
});

test("without per-message details a user message is sent as typed", async (t) => {
  covers(t, "environment-context.perMessageDetails:off");
  const h = await harness(t, { features: [ID, STYLE], options: options(), script: [say("Hi.")] });
  await h.send("Hello.");
  assert.deepEqual(userParts(h.requests()[0])[0], ["Hello."]);
});

test("one reference folder is listed in the system prompt", async (t) => {
  covers(t, "environment-context.references:one", "environment-context#references-listed");
  const h = await harness(t, { features: [ID, STYLE], options: options({ environmentBlock: "off", references: [{ name: "docs", path: "docs", description: "The product manual." }] }), files: { "docs/a.md": "a" }, script: [say("Hi.")] });
  await h.send("Hello.");
  const folder = folderOf(h.requests()[0]);
  assert.equal(systemText(h.requests()[0]), `Reference folders, to read when they help:\n- docs: ${folder}/docs. The product manual.\n\nYou are lead.`);
});

test("several reference folders are listed in Kilo Code's block under its style", async (t) => {
  covers(t, "environment-context.references:many", "environment-context#references-listed");
  const references = [
    { name: "specs", path: "specs", description: "Specifications." },
    { name: "api", path: "api", description: "The API." },
  ];
  const h = await harness(t, { features: [ID, STYLE], options: options({ environmentBlock: "off", references }, "kilo"), script: [say("Hi.")] });
  await h.send("Hello.");
  const folder = folderOf(h.requests()[0]);
  assert.equal(
    systemText(h.requests()[0]),
    `Project references provide additional directories that can be accessed when relevant.\n<available_references>\n  <reference>\n    <name>api</name>\n    <path>${folder}/api</path>\n    <description>The API.</description>\n  </reference>\n  <reference>\n    <name>specs</name>\n    <path>${folder}/specs</path>\n    <description>Specifications.</description>\n  </reference>\n</available_references>\n\nYou are lead.`,
  );
});

test("a reference folder outside the environment stops the harness from opening, naming it", async (t) => {
  covers(t, "environment-context#reference-outside-refused");
  await assert.rejects(
    harness(t, { features: [ID, STYLE], options: options({ references: [{ name: "home", path: "../..", description: "" }] }), script: [] }),
    /The reference "home" points to .*, outside the environment folder/,
  );
});
