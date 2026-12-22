// The environment-context feature through the public API: the runtime context naming the environment folder and
// whether approvals are answered, Kilo Code's <env> block, the reference folders, and Kilo Code's per-message
// details on each user message.
import assert from "node:assert/strict";
import { call, covers, harness, say, systemText, test } from "../../../testing/index.mjs";
import { userParts, userTexts } from "../../system-prompt-assembly/e2e/messages.mjs";
import { testClock, withClock } from "../../date-time/e2e/clock.mjs";
import environmentContext from "../feature.mjs";
import { DSH_APPROVAL_ASK, DSH_APPROVAL_NONE, LITTLEWHALE_APPROVAL_ASK, LITTLEWHALE_APPROVAL_NONE, LITTLEWHALE_APPROVAL_PARENT, LITTLEWHALE_NOTHING_ASKS } from "../texts.mjs";

const ID = "environment-context";
const STYLE = "system-prompt-assembly";

/** The options of this feature with some set, and the wording style. */
const options = (own = {}, style = "littlewhale") => ({
  [ID]: { environmentBlock: "runtime-context", perMessageDetails: false, references: [], ...own },
  [STYLE]: { promptStyle: style, harnessIdentity: "none", fallbackPrompt: "name-only", sectionOrder: "littlewhale", promptVariables: false },
});

/** An agent with a tool, and rules that ask about its every call. */
const ASKING = { features: [ID, STYLE, "permission-modes", "permission-rules"], agents: [{ tools: ["write"] }] };
const asking = (mode = "ask") => ({ "permission-modes": { permissionMode: mode }, "permission-rules": { permissionRules: [], sensitivePaths: [] } });

/** The runtime-context message of a request: the user message DeepSeek Harness writes about the session. */
const runtimeContext = (request) => userTexts(request).find((text) => text.startsWith("<system-reminder>\nThe following information describes your current session:"));

/** The environment folder as the runtime names it: the working directory of its first runtime context. */
const folderOf = (request) => JSON.parse(/Current working directory: (".*")\./.exec(runtimeContext(request))[1]);

test("under runtime-context the session context names the folder as the only place to work and says nothing waits for approval", async (t) => {
  covers(t, "environment-context.environmentBlock:runtime-context", "environment-context#folder-in-context", "environment-context#context-once");
  const h = await harness(t, { features: [ID, STYLE], options: options(), agents: [{ tools: ["read"] }], files: { "a.txt": "a" }, script: [call("read", { file_path: "a.txt" }), say("Done.")] });
  await h.send("Read a.txt.");
  const [first, second] = h.requests();
  const folder = folderOf(first);
  assert.equal(
    runtimeContext(first),
    `<system-reminder>\nThe following information describes your current session:\n\nCurrent working directory: ${JSON.stringify(folder)}.\n\nEnvironment folder: ${JSON.stringify(folder)}. Read and write files only inside it.\n\n${LITTLEWHALE_NOTHING_ASKS}\n</system-reminder>`,
  );
  assert.equal(userTexts(second).filter((text) => text.includes("describes your current session")).length, 1, "the next step sends no new context");
  assert.equal(systemText(second), systemText(first));
});

test("the context says who approves: the user, nobody, or that nothing asks; DeepSeek Harness's words under its style", async (t) => {
  covers(t, "environment-context#approval-truth");
  const told = async (spec) => {
    const h = await harness(t, { ...ASKING, script: [say("Hi.")], ...spec, options: { ...options(), ...asking(), ...spec.options } });
    await h.send("Hello.");
    return runtimeContext(h.requests()[0]);
  };
  const client = { approvals: true };
  assert.ok((await told({ client })).endsWith(`\n\n${LITTLEWHALE_APPROVAL_ASK}\n</system-reminder>`));
  assert.ok((await told({})).endsWith(`\n\n${LITTLEWHALE_APPROVAL_NONE}\n</system-reminder>`));
  assert.ok((await told({ client, options: asking("full") })).endsWith(`\n\n${LITTLEWHALE_NOTHING_ASKS}\n</system-reminder>`));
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

test("a change of the session's permission mode changes what the agent is told of approvals", async (t) => {
  covers(t, "environment-context#approval-truth");
  const own = asking("full");
  const h = await harness(t, { ...ASKING, options: { ...options(), ...own, "permission-modes": { permissionMode: "full", sessionModeOverride: true } }, client: { approvals: true }, script: [say("One."), say("Two.")] });
  await h.send("Hello.");
  await h.node.command("permission-mode", { session: h.node.session, mode: "ask" });
  await h.send("Again.");
  const [first, second] = h.requests();
  assert.ok(runtimeContext(first).includes(LITTLEWHALE_NOTHING_ASKS));
  assert.ok(userTexts(second).at(-1).includes(LITTLEWHALE_APPROVAL_ASK) || userTexts(second).some((text) => text.includes(LITTLEWHALE_APPROVAL_ASK)));
});

/** What a lead and the subagent it launches are told, under these approval-flow options. */
async function toldBoth(t, flow, client) {
  const h = await harness(t, {
    features: [...ASKING.features, "approval-flow", "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["write", "subagent"] }, { id: "helper", tools: ["write"] }],
    swarm: { subagents: { enabled: true, agentIds: ["helper"], parallel: 1, serial: null, stopOthers: false } },
    options: { ...options(), ...asking(), "permission-rules": { permissionRules: [{ permission: "subagent", pattern: "*", action: "allow" }], sensitivePaths: [] }, "approval-flow": flow },
    client,
    script: { lead: [call("subagent", { description: "Help", agent: "helper", prompt: "Hello." }), say("Done.")], helper: [say("Hi.")] },
  });
  await h.send("Get help.");
  return ["lead", "helper"].map((agent) => /\n\n([^\n]*)\n<\/system-reminder>$/.exec(runtimeContext(h.requests(agent)[0]))[1]);
}

test("a subagent is told who approves its own calls: nobody when they are refused, the agent that launched it when the agents decide", async (t) => {
  covers(t, "environment-context#approval-truth");
  assert.deepEqual(await toldBoth(t, { subagentApprovals: "reject" }, { approvals: true }), [LITTLEWHALE_APPROVAL_ASK, LITTLEWHALE_APPROVAL_NONE]);
  assert.deepEqual(await toldBoth(t, { approvalsDecidedBy: "agents" }, {}), [LITTLEWHALE_NOTHING_ASKS, LITTLEWHALE_APPROVAL_PARENT]);
});

const SANDBOX = "Your commands run in a sandbox: they write only inside the environment folder, and their temporary files go in $TMPDIR, not /tmp.";
const LOCAL = "They reach the internet, but no address of this computer (localhost, 127.0.0.1) or its network.";

test("an agent whose commands are confined reads what they write and reach, by the sandbox and the network they have", { skip: process.platform !== "darwin" && "the OS sandbox is tested on macOS" }, async (t) => {
  covers(t, "environment-context#commands-truth");
  const told = async (sandbox, network, tools = ["bash"]) => {
    const h = await harness(t, {
      features: [ID, STYLE, "os-sandbox", "network-egress"],
      options: { ...options(), "os-sandbox": { sandbox, escalation: "off" }, "network-egress": network },
      agents: [{ tools }],
      script: [say("Hi.")],
    });
    await h.send("Hello.");
    return runtimeContext(h.requests()[0]);
  };
  const line = (text) => /\n\n(Your commands run .*)\n/.exec(text)?.[1];
  assert.equal(line(await told("os-required", { shellNetwork: "public-only" })), `${SANDBOX} ${LOCAL}`);
  assert.equal(line(await told("os-preferred", { shellNetwork: "allow" })), SANDBOX, "with the whole network, nothing is said of it");
  assert.equal(line(await told("os-required", { shellNetwork: "allowlist", allowedHosts: ["example.com"] })), `${SANDBOX} On the network they reach only example.com.`);
  assert.equal(line(await told("os-required", { shellNetwork: "deny" })), `${SANDBOX} They have no network.`);
  assert.equal(line(await told("software", { shellNetwork: "public-only" })), undefined);
  assert.equal(line(await told("off", { shellNetwork: "public-only" })), undefined);
  assert.equal(line(await told("os-required", { shellNetwork: "public-only" }, ["read"])), undefined, "an agent without a shell");
});

test("an agent without a shell reads where the commands of the agents it launches write", { skip: process.platform !== "darwin" && "the OS sandbox is tested on macOS" }, async (t) => {
  covers(t, "environment-context#commands-truth");
  const told = async (sandbox) => {
    const h = await harness(t, {
      features: [ID, STYLE, "os-sandbox", "agent-definition", "subagents", "agent-messaging"],
      options: { ...options(), "os-sandbox": { sandbox, escalation: "off" } },
      agents: [{ tools: ["subagent"] }, { id: "helper", tools: ["bash"] }],
      swarm: { subagents: { enabled: true, agentIds: ["helper"], parallel: 1, serial: null, stopOthers: false } },
      script: [say("Hi.")],
    });
    await h.send("Hello.");
    return runtimeContext(h.requests("lead")[0]);
  };
  const line = `The commands of the agents you launch run in a sandbox: ${SANDBOX.slice(SANDBOX.indexOf("they write"))}`;
  assert.ok((await told("os-required")).includes(`\n\n${line}\n`));
  assert.ok(!(await told("off")).includes("agents you launch"));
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
