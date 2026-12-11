// Slash commands through the public API: /compact and /permission run their node commands and leave no user
// message in the history; command files with $ARGUMENTS, $1 $2, and no placeholder; the shell in a command file;
// a command file run as a subtask; a skill run as a command; and a /name nothing answers, which stays a prompt.
import assert from "node:assert/strict";
import { covers, harness, say, test } from "../../../testing/index.mjs";
import { CORE, contextOptions, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";
import { skillFolder, skillText, userTexts } from "./fixtures.mjs";

/** The user messages of the lead's session log. */
const loggedUserTexts = (h) =>
  h.sessionEvents(h.node.session).filter((event) => event.type === "user/message").map((event) => event.data.content.map((block) => block.text ?? "").join(""));

/** The last user text of a request that is not a reminder DeepSeek Harness adds (the working directory). */
const said = (request) => userTexts(request).filter((text) => !text.startsWith("<system-reminder>")).at(-1);

/** The skills feature's notices. */
const skillNotices = (h) => h.eventsOf("notice").filter((event) => event.feature === "skills").map((event) => event.text);

test("/compact compacts the conversation, calls no model, and puts no user message in the history", async (t) => {
  covers(t, "skills#compact-command");
  const features = [...CORE, "rolling-drop", "skills"];
  const h = await harness(t, {
    features,
    agents: [smallAgent({ contextWindow: 8000 })],
    options: { ...contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" } }, features), skills: { skillRoots: [] } },
    script: [say("One."), say("Two."), say("Three.")],
  });
  await h.send("first message");
  await h.send("second message");
  const answer = await h.send("/compact");
  assert.equal(answer.error, false, answer.text);
  await h.seen("session", (event) => event.event.type === "compaction/prune");
  await h.seen("notice", (event) => event.feature === "skills");
  assert.equal(h.requests().length, 2, "the command made no model request");
  assert.ok(!loggedUserTexts(h).some((text) => text.includes("/compact")));
  assert.deepEqual(skillNotices(h), ["The conversation was compacted."]);
  const after = await h.send("Still there?");
  assert.equal(after.error, false, after.text);
  assert.ok(!userTexts(h.requests()[2]).some((text) => text.includes("/compact")));
});

test("/permission changes the session's permission mode and puts no user message in the history", async (t) => {
  covers(t, "skills#control-commands");
  const h = await harness(t, {
    features: ["permission-modes", "skills"],
    agents: [{ tools: [] }],
    options: { "permission-modes": { permissionMode: "ask", sessionModeOverride: true }, skills: { skillRoots: [] } },
    script: [say("Hi.")],
  });
  await h.send("/permission full");
  await h.seen("notice", (event) => event.feature === "skills");
  assert.deepEqual(skillNotices(h), ["Permission mode: full."]);
  assert.ok(h.sessionEvents(h.node.session).some((event) => event.type === "plugin:littlewhale/permission-modes"));
  await h.send("Hello.");
  assert.deepEqual(userTexts(h.requests()[0]).filter((text) => text.startsWith("/")), []);
});

test("command files take $ARGUMENTS, $1 and $2 with the rest in the last, and the arguments after a blank line; the first folder's file wins", async (t) => {
  covers(t, "skills#template-arguments", "skills#template-positional", "skills#template-append", "skills.templateCommands:on", "skills.commandDirs:many");
  const first = await skillFolder(t, {
    "review.md": "---\ndescription: Review code\n---\n\nReview $ARGUMENTS now.\n",
    "pair.md": "first=$1 rest=$2",
    "plain.md": "Do the plain thing.",
  });
  const second = await skillFolder(t, { "review.md": "The second folder's review." });
  const h = await harness(t, {
    features: ["skills"],
    agents: [{ tools: [] }],
    options: { skills: { skillRoots: [], templateCommands: true, commandDirs: [first, second] } },
    script: [say("One."), say("Two."), say("Three.")],
  });
  await h.send("/review a b");
  await h.send("/pair x y z");
  await h.send("/plain with care");
  const last = (index) => said(h.requests()[index]);
  assert.equal(last(0), "Review a b now.");
  assert.equal(last(1), "first=x rest=y z");
  assert.equal(last(2), "Do the plain thing.\n\nwith care");
});

test("with the shell on, a command file outside the environment gets its commands' output; off, !`cmd` stays as written", async (t) => {
  covers(t, "skills.commandShell:on", "skills.commandShell:off", "skills.commandDirs:one");
  const dir = await skillFolder(t, { "today.md": "Status: !`echo all green`" });
  for (const [shell, expected] of [[true, "Status: all green"], [false, "Status: !`echo all green`"]]) {
    const h = await harness(t, { features: ["skills"], agents: [{ tools: [] }], options: { skills: { skillRoots: [], commandDirs: [dir], commandShell: shell } }, script: [say("Ok.")] });
    await h.send("/today");
    assert.equal(said(h.requests()[0]), expected);
  }
});

test("a /name nothing answers reaches the model as written, and so does a command file when command files are off or no folder is set", async (t) => {
  covers(t, "skills#unknown-command-prompt", "skills.templateCommands:off", "skills.commandDirs:empty");
  const dir = await skillFolder(t, { "review.md": "Review $ARGUMENTS." });
  const runs = [
    [{ templateCommands: true, commandDirs: [dir] }, "/nothing here"],
    [{ templateCommands: false, commandDirs: [dir] }, "/review a b"],
    [{ templateCommands: true, commandDirs: [] }, "/review a b"],
  ];
  for (const [skills, text] of runs) {
    const h = await harness(t, { features: ["skills"], agents: [{ tools: [] }], options: { skills: { skillRoots: [], ...skills } }, script: [say("Ok.")] });
    await h.send(text);
    assert.equal(said(h.requests()[0]), text);
  }
});

test("a command file with subtask: true runs in a subagent, and the lead reads its answer", async (t) => {
  covers(t, "skills#template-subtask");
  const dir = await skillFolder(t, { "audit.md": "---\nagent: coder\nsubtask: true\n---\nAudit $ARGUMENTS." });
  const h = await harness(t, {
    features: ["agent-definition", "subagents", "skills"],
    agents: [{ tools: [] }, { id: "coder" }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    options: { skills: { skillRoots: [], commandDirs: [dir] } },
    script: { lead: [say("Thanks.")], coder: [say("Two issues found.")] },
  });
  await h.send("/audit the login form");
  assert.match(said(h.requests("coder")[0]), /Audit the login form\.$/);
  assert.match(said(h.requests()[0]), /^The command \/audit ran as a subtask of \S+, which answered:\n\nTwo issues found\.$/);
});

test("/name naming a skill adds its instructions to the turn; with skills as commands off it stays a prompt", async (t) => {
  covers(t, "skills#skill-command", "skills.skillsAsCommands:on", "skills.skillsAsCommands:off");
  const folder = await skillFolder(t, { "deploy/SKILL.md": skillText("deploy", { body: "Deploy with care." }) });
  for (const [on, loads] of [[true, true], [false, false]]) {
    const h = await harness(t, { features: ["skills"], agents: [{ tools: [] }], options: { skills: { skillRoots: [folder], skillsAsCommands: on, commandDirs: [] } }, script: [say("Ok.")] });
    await h.send("/deploy now");
    const texts = userTexts(h.requests()[0]);
    assert.ok(texts.includes("/deploy now"));
    assert.equal(texts.some((text) => text.startsWith('<skill_content name="deploy">') && text.includes("Deploy with care.")), loads);
  }
});
