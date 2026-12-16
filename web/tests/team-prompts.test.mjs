// The prompts of the Kanban boards' teams (prompts/littlewhale/agents/kanban/ and Self-Improvement's product team),
// read against what the board really gives their agents: the kinds of call its first message names, the board's tools
// and the verdicts they take, the tools of each agent's item, and the commit author and trailer a call is given. The
// first tests are the contracts that keep the prompts and the code saying the same words; the later ones keep what
// the live runs on a small model showed.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { agentCode } from "../../engine/features/agent-definition/rules.mjs";
import { KIND_TEXT } from "../board-messages.mjs";
import { TOOL_NAMES as BOARD_TOOLS, VERDICTS } from "../board-tools.mjs";
import { promptSection } from "../public/agent.js";
import { ACTIONS } from "../public/board.js";
import { TOOLS } from "../public/swarm.js";

const root = new URL("../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const KANBAN = "prompts/littlewhale/agents/kanban/";
const PRODUCT = ["product-manager", "junior-product-manager", "technical-product-manager"];
const BOARD_LEAD = "littlewhale/agents/kanban/board-lead.md";
const WRITERS = ["vendor/deepseek-harness/files/edit.json", "vendor/deepseek-harness/files/write.json"];

/** A prompt file's text, without its front matter. */
const body = async (path) => (await read(`prompts/${path}`)).replace(/^---\n[\s\S]*?\n---\n/, "");
const kanban = (name) => body(`littlewhale/agents/kanban/${name}.md`);
const product = (name) => body(`littlewhale/agents/self-improvement/${name}.md`);
/** The names of the Kanban prompt files, without `.md`. */
const kanbanNames = async () => (await readdir(new URL(KANBAN, root))).map((file) => file.replace(/\.md$/, ""));

/** The team agents: each item, the text its prompts add, and whether it is a lead (it takes the board's section). */
async function teamAgents() {
  const files = [...(await readdir(new URL("agents/littlewhale/kanban/", root))).map((name) => `agents/littlewhale/kanban/${name}`), ...PRODUCT.map((name) => `agents/littlewhale/self-improvement/${name}.json`)];
  return Promise.all(files.map(async (file) => {
    const agent = JSON.parse(await read(file));
    const texts = await Promise.all(agent.prompts.map(async (prompt) => (prompt.section ? promptSection(await body(prompt.path), prompt.section) : body(prompt.path))));
    const lead = agent.prompts.some((prompt) => prompt.path === BOARD_LEAD && prompt.section === "Your board");
    return { file, agent, text: texts.join("\n"), own: await body(agent.prompts[0].path), lead };
  }));
}

/** A team agent's item and composed prompt, by the name its item gives. */
async function teamAgent(name) {
  const found = (await teamAgents()).find(({ agent }) => agent.name === name);
  assert.ok(found, `${name} is a team agent`);
  return found;
}

/** Every tool file of the library, as an agent's item names it. */
async function toolPaths(dir = "") {
  const paths = [];
  for (const entry of await readdir(new URL(`tools/${dir}`, root), { withFileTypes: true })) {
    if (entry.isDirectory()) paths.push(...(await toolPaths(`${dir}${entry.name}/`)));
    else if (entry.name.endsWith(".json")) paths.push(`${dir}${entry.name}`);
  }
  return paths;
}

/** The tool id of every tool file of the library. */
async function toolIds() {
  const ids = new Map();
  for (const path of await toolPaths()) ids.set(path, JSON.parse(await read(`tools/${path}`)).id);
  return ids;
}

// The contracts.

/**
 * Every kind of call, as the second line of a call's first message says it (board-messages.mjs `KIND_TEXT`), with
 * the placeholders a prompt writes for what changes: `<ticket>` for a ticket's id, `<who>` for whoever acted. A
 * prompt names a kind by the line's first clause, after the ticket id a line may start with.
 */
function kindsOfCall() {
  const ticket = (type) => ({ id: "<ticket>", type });
  const lines = [
    KIND_TEXT.take(ticket("story")),
    KIND_TEXT.answered(ticket("story"), "<who>"),
    KIND_TEXT.reviewed(ticket("development")),
    KIND_TEXT.reviewAgain(ticket("review"), "<ticket>", "<who>"),
    KIND_TEXT.waited(ticket("qa"), ["<ticket>"]),
    KIND_TEXT.checkAgain(ticket("qa"), ["<ticket>"], true),
    KIND_TEXT.reopened(ticket("story"), "<who>"),
    KIND_TEXT.returned(ticket("story"), "<who>"),
    ...["story", "issue", "development"].flatMap((type) => [KIND_TEXT.resolved(ticket(type)), KIND_TEXT.feedback(ticket(type), "<who>"), KIND_TEXT.merge(ticket("merge"), ticket(type))]),
    KIND_TEXT.back(ticket("story")),
    KIND_TEXT.idle(),
  ];
  return Object.fromEntries(lines.map((line) => [line.replace(/^<ticket>: /, "").split(/: |\. /)[0], line]));
}

/** The bold cases of a prompt's "What wakes you", as written. */
const wakeCases = (text) => [...(promptSection(text, "What wakes you") ?? "").matchAll(/^- \*\*([^*]+)\*\*/gm)].map((match) => match[1].replace(/:$/, ""));

test("each case of a lead's \"What wakes you\" is a kind of call the board's first message names, in the same words", async () => {
  const kinds = kindsOfCall();
  let seen = 0;
  for (const { file, text, lead } of await teamAgents()) {
    const cases = wakeCases(text);
    if (!lead) {
      assert.deepEqual(cases, [], `${file}: a collaborator is woken only by its lead's brief`);
      continue;
    }
    assert.ok(cases.length, `${file}: a lead says what wakes it`);
    for (const phrase of cases) {
      seen += 1;
      assert.ok(Object.hasOwn(kinds, phrase), `${file}: "${phrase}" is not a kind of call the board names (${Object.keys(kinds).join(" | ")})`);
    }
  }
  assert.ok(seen >= 40, `the prompts name ${seen} cases`);
  // The Developer tells a peer review's questions from the answers to its own.
  const developer = wakeCases(await kanban("developer"));
  for (const line of [KIND_TEXT.reviewed({ id: "<ticket>" }), KIND_TEXT.answered({ id: "<ticket>" }, "<who>")]) {
    assert.ok(developer.some((phrase) => kinds[phrase] === line), `the Developer is woken by: ${line}`);
  }
});

test("a team's prompt names only tools its agent has: the board's when it is a lead, else its item's", async () => {
  const ids = await toolIds();
  const known = new Set([...ids.values(), ...BOARD_TOOLS].filter((id) => typeof id === "string"));
  for (const { file, agent, text, lead } of await teamAgents()) {
    const has = new Set(agent.tools.map((path) => ids.get(path)));
    if (lead) for (const name of BOARD_TOOLS) has.add(name);
    const named = [...text.matchAll(/`([a-z_]+)`/g)].map((match) => match[1]).filter((name) => known.has(name));
    for (const name of new Set(named)) assert.ok(has.has(name), `${file}: its prompt names \`${name}\`, which it does not have`);
  }
});

test("every verdict a prompt names is one `ticket_finish` takes, and no team rejects: it asks", async () => {
  // The words of the board's actions a prompt may write as a verdict; a note and a creation are no verdict.
  const words = new Set([...ACTIONS.filter((name) => !["create", "note"].includes(name)), "reject"]);
  let verdicts = 0;
  for (const { file, agent, text } of await teamAgents()) {
    for (const [, word] of text.matchAll(/`([a-z-]+)`/g)) {
      if (!words.has(word)) continue;
      verdicts += 1;
      assert.ok(VERDICTS.includes(word), `${file}: \`${word}\` is not a verdict of ticket_finish (${VERDICTS.join(", ")})`);
    }
    for (const [, word] of text.matchAll(/`ticket_finish`[^.\n]*? with `([a-z-]+)`/g)) assert.ok(VERDICTS.includes(word), `${file}: ticket_finish with \`${word}\``);
    for (const words of [text, agent.description ?? "", agent.toolDescription ?? ""]) assert.doesNotMatch(words, /\breject/i, `${file}: a team that does not go on asks the ticket's creator`);
  }
  assert.ok(verdicts >= 30, `the prompts name ${verdicts} verdicts`);
});

test("an agent writes files only when it commits them, and a collaborator that only reads holds no tool that writes", async () => {
  for (const { file, agent, own, lead } of await teamAgents()) {
    const writes = WRITERS.some((path) => agent.tools.includes(path));
    assert.equal(writes, /`git commit\b/.test(own), `${file}: ${writes ? "it writes files, and its prompt commits them" : "it holds no tool that writes, and commits nothing"}`);
    if (!lead && /\b[Cc]hange no file\b/.test(own)) assert.ok(!writes, `${file}: it changes no file`);
  }
});

test("every lead takes the shared text: the board's section, and how to ask a collaborator exactly when it has collaborators", async () => {
  const agents = await teamAgents();
  const leads = agents.filter((item) => item.lead);
  assert.ok(leads.length >= 10, `${leads.length} leads`);
  for (const { file, agent } of leads) {
    const asks = agent.tools.includes(TOOLS.subagent);
    const sections = agent.prompts.filter((prompt) => prompt.path === BOARD_LEAD).map((prompt) => prompt.section);
    assert.deepEqual(sections, asks ? ["Your board", "Asking a collaborator"] : ["Your board"], file);
  }
  for (const { file, agent } of agents.filter((item) => !item.lead)) assert.ok(!agent.prompts.some((prompt) => prompt.path === BOARD_LEAD), `${file}: a collaborator is not told of the board`);
  // The shared file names, in plain words, the items that take it.
  const source = /^source: (.*)$/m.exec(await read(`${KANBAN}board-lead.md`))[1];
  assert.doesNotMatch(source, /\*/);
  assert.match(source, /agents\/littlewhale\/kanban\//);
  assert.match(source, /agents\/littlewhale\/self-improvement\/product-manager\.json/);
});

test("every lead's logbook keeps what stays true about how to work here, never what the project has today", async () => {
  for (const { file, text, lead } of await teamAgents()) {
    if (!lead) continue;
    assert.match(text, /what will still be true next month about how to work here/, file);
    assert.match(text, /nothing about what the project has or lacks today/, file);
  }
});

test("a lead has two keys in its own words: it asks a ticket's creator with its opinion, cancels only what it created, and writes only what was seen", async () => {
  const board = promptSection(await kanban("board-lead"), "Your board");
  assert.match(board, /ask its creator with `ticket_ask`, with your questions and your opinion/);
  assert.match(board, /You cancel only tickets you created/);
  assert.match(board, /Write on the board only what you or a collaborator saw/);
  assert.match(board, /Whoever changes the project puts right, in the same change, the documentation that change makes untrue; whoever checks a change checks that too/);
});

// What the live runs of the Software development board on a small model showed (the findings of kanban-tests/), kept
// in the teams' new shape.

test("every commit a team makes carries the author and trailer its call's first message names", async () => {
  for (const name of await kanbanNames()) {
    const text = await kanban(name);
    for (const line of text.split("\n").filter((item) => /`git commit\b/.test(item))) assert.match(line, /--author="<[^>]+>"/, `${name}: ${line.trim()}`);
    assert.doesNotMatch(text, /never set the commit's author/, `${name}: it may set the author it is given`);
  }
  // The collaborators that commit learn the author and trailer from their lead's brief.
  assert.match(await kanban("developer"), /\n\s*Author: <[^\n]*\n\s*Trailer: </, "the Developer's brief to the Coder");
  assert.match(await kanban("qa-lead"), /Author: <[^\n]*\n\s*Trailer: </, "the QA Lead's brief to the Test Writer");
});

test("a prompt that commits with the brief's Trailer leaves it out when the Trailer is none, as the message says when there is none", async () => {
  for (const name of await kanbanNames()) {
    const text = await kanban(name);
    if (!/git commit[^\n]*-m "<the (brief's )?[Tt]railer/.test(text)) continue;
    assert.match(text, /[Ll]eave out the second `-m` when (the brief's Trailer|its Trailer line) is `none`/, name);
    assert.doesNotMatch(text, /no trailer/, name);
  }
});

test("a reviewer files the issue first, one with every fault, then its note and its verdict, and checks again only what failed when the ticket comes back", async () => {
  for (const name of ["design-reviewer", "security-reviewer"]) {
    const text = await kanban(name);
    assert.match(text, /one issue with every/, name);
    const filed = /[Ff]ile the issue first[^\n]*\n[^\n]*Then `ticket_finish` with `advance`, its note/.exec(text);
    assert.ok(filed, `${name}: the issue first, then the note and the verdict`);
    assert.match(text, /the board makes this ticket wait for the issue and brings it back to you when it is done/, name);
    // An issue's dependencies are tickets that exist: never the id it is about to get.
    assert.match(text, /An issue depends on no ticket, unless a ticket that already exists must be merged first/, name);
    assert.match(promptSection(text, "What wakes you"), /check again only what failed then/i, name);
  }
  // QA files an issue for each criterion the product fails, then advances, and gives again only the criteria that failed.
  const qa = await kanban("qa-lead");
  assert.match(promptSection(qa, "How you work"), /file it as an issue, one for each, with `ticket_create`, type `issue`[^\n]*Then `advance`/);
  assert.match(promptSection(qa, "What wakes you"), /check again only what failed then/);
  assert.match(promptSection(qa, "What wakes you"), /Give the Test Writer again only the criteria that failed/);
});

test("a retaken ticket is checked on the folder the board brought up to date: no prompt merges the base itself", async () => {
  // The board brings a ticket's branch up to date with the branch it was cut from before each call, and its first
  // message says so; a checker that merged in the person's directory could change what is not its own.
  for (const name of ["test-writer", "design-reviewer", "security-reviewer", "work-checker"]) assert.doesNotMatch(await kanban(name), /`git merge [-<]/, name);
  assert.doesNotMatch(await kanban("qa-lead"), /update the folder/);
  // A folder that could not be brought up to date: the first message says what to do (MESSAGE_TEXT.notUpdated, in
  // board-messages.test.mjs), and no prompt says it again.
  for (const name of ["developer", "qa-lead", "technical-writer", "design-reviewer", "security-reviewer"]) assert.doesNotMatch(await kanban(name), /could not be brought up to date/, name);
  // An issue that came back is judged on what the Work Checker saw; the retaken QA ticket runs the real check again.
  assert.doesNotMatch(promptSection(await kanban("qa-lead"), "An issue that came back"), /Test Writer/);
});

test("the Architect makes the security ticket wait for the code, checks a story's size before it creates, and resumes without duplicates", async () => {
  const text = await kanban("architect");
  assert.match(text, /A `security` ticket when Security Adviser answered `Check needed: yes`[^\n]*depends on the development tickets that build those places/);
  const step = /4\. \*\*Ask Development Planner\*\*[^\n]*/.exec(text)[0];
  assert.ok(step.indexOf("more than eight") < step.indexOf("create each"), "the size check comes before any ticket is created");
  assert.match(step, /`ticket_ask` the story's creator[^\n]*create nothing/, "a story too large goes back to its creator, and nothing is created");
  assert.match(promptSection(text, "What wakes you"), /follow "A story to design" for what the note asks that is not there yet/);
  assert.match(promptSection(await kanban("developer"), "What wakes you"), /what the note asks, and is not done yet/);
});

test("every agent that creates tickets knows what to do with their merge tickets", async () => {
  for (const name of ["architect", "developer", "qa-lead", "design-reviewer", "security-reviewer"]) assert.match(await kanban(name), /merge ticket/i, name);
  assert.match(await product("product-manager"), /merge ticket/i);
});

test("answer forms hold placeholders, not example values", async () => {
  const files = [...(await readdir(new URL(KANBAN, root))).map((file) => `littlewhale/agents/kanban/${file}`), ...PRODUCT.map((name) => `littlewhale/agents/self-improvement/${name}.md`)];
  for (const path of files) {
    for (const block of (await body(path)).match(/```[\s\S]*?```/g) ?? []) assert.doesNotMatch(block, /such as "/, `${path}: ${block}`);
  }
});

/** The browser tools a check meets a page with: open it, read it, click, type, drag, press a key, and ask it what is not text. */
const BROWSER_TOOLS = ["browser_navigate", "browser_snapshot", "browser_click", "browser_type", "browser_drag", "browser_press_key", "browser_evaluate"];

/** The agents that meet a page: QA's and the designer's checks, and the creator's review of what they checked. */
const PAGE_CHECKERS = ["Test Writer", "Design Reviewer", "Work Checker"];

test("the Test Writer, the Design Reviewer, and the Work Checker have the browser tools to meet a page and ask it, and no screenshot", async () => {
  const ids = await toolIds();
  for (const name of PAGE_CHECKERS) {
    const { agent, text } = await teamAgent(name);
    const browser = agent.tools.map((path) => ids.get(path)).filter((id) => typeof id === "string" && id.startsWith("browser_"));
    assert.deepEqual(browser.sort(), [...BROWSER_TOOLS].sort(), `${name}: exactly the browser tools a check needs`);
    assert.match(text, /`browser_navigate`/, `${name}: its prompt says how a page is opened`);
    assert.match(text, /[Rr]ead(ing|s)? a page's source or text from a file/, `${name}: reading a page's source shows nothing a person sees`);
    assert.match(text, /Use what the project already has and your tools/, name);
  }
  // Nothing else of a board's teams opens a browser.
  for (const { agent } of await teamAgents()) {
    if (PAGE_CHECKERS.includes(agent.name)) continue;
    assert.ok(!agent.tools.some((path) => ids.get(path)?.startsWith?.("browser_")), `${agent.name} has no browser tool`);
  }
});

// What the second live run showed (the findings of kanban-tests/2): a canvas has no text, and the model has no vision.
test("the page checkers read what is not text by asking the page, look twice at what moves, and click a canvas where the page says", async () => {
  for (const name of PAGE_CHECKERS) {
    const { text } = await teamAgent(name);
    const method = promptSection(text, "What a snapshot cannot show");
    assert.ok(method, `${name}: its prompt has the method`);
    assert.match(method, /What is text, read with `browser_snapshot`/, name);
    assert.match(method, /What is not text[^\n]*ask the page with `browser_evaluate`/, name);
    assert.match(method, /must move or change, ask twice, with a wait between, and compare the two answers/, name);
    assert.match(method, /the value the page returned, with the question you asked/, name);
    assert.match(method, /a place the page gave you[^\n]*never a guessed place/, name);
    // A method, not an example a small model copies.
    assert.doesNotMatch(method, /getImageData|getBoundingClientRect|querySelector|```/, name);
  }
});

test("QA checks each criterion of a ticket with no steps, one at a time, in the page, and commits a test only where the project has a runner", async () => {
  const lead = await kanban("qa-lead");
  assert.match(lead, /and no steps/, "a QA ticket carries the story and its criteria, no steps");
  assert.match(promptSection(lead, "How you work"), /Give each criterion to the Test Writer\*\*, one at a time/);
  assert.match(lead, /reads a page's source or text from a file is not an end-to-end test and does not pass a QA ticket/);
  const writer = await kanban("test-writer");
  assert.match(writer, /You decide the steps, with the page in front of you/);
  assert.match(promptSection(writer, "One script for each step"), /Ask the page for all that a step must show in one script/);
  assert.match(writer, /only when the project already has an end-to-end runner/);
  // What the Architect asks of QA: behaviours a person meets and what they see, never steps, a file, or a runner.
  const form = /```\nAnswer: <how many> checks[\s\S]*?```/.exec(await kanban("qa-planner"))[0];
  assert.doesNotMatch(form, /[Ss]teps?\b|test file|runner/);
});

test("the project's end-to-end command is read by the Test Writer from the rules' table, and passed by no one", async () => {
  assert.match(await read("boards/littlewhale/rules/AGENTS.md"), /^\| End-to-end tests \| \(to be filled in\) \|$/m);
  const writer = promptSection(await kanban("test-writer"), "How you work");
  assert.match(writer, /the `End-to-end tests` row of the test table in the project's instruction file/);
  assert.match(writer, /write no test, and look for no runner/);
  for (const name of ["qa-planner", "architect", "qa-lead"]) assert.doesNotMatch(await kanban(name), /`E2E`|^E2E:/m, name);
});

test("the QA Lead has a branch for each way a check ends: met, a fault of the check, a fault of the product, or blocked", async () => {
  const form = /```\nAnswer: [\s\S]*?```/.exec(await kanban("test-writer"))[0];
  assert.match(form, /^Answer: <met \| not met \| blocked>: /m, "the Test Writer's first line says met, not met, or blocked");
  const steps = promptSection(await kanban("qa-lead"), "How you work");
  assert.match(steps, /It is the check's fault[^\n]*brief it once more/);
  assert.match(steps, /Otherwise it is the product's fault/);
  assert.match(steps, /first line says `blocked`[^\n]*`ticket_ask`/);
});

test("a creator reviews a ticket that came back in its work: the Work Checker runs the tests and checks each Accepted when, and the creator approves what was seen", async () => {
  const architect = promptSection(await kanban("architect"), "A ticket that came back");
  assert.match(architect, /The work is in the folder of your first message/);
  assert.doesNotMatch(architect, /Project Reader/, "the reader that cannot run anything does not check work");
  for (const text of [architect, await kanban("developer"), promptSection(await kanban("qa-lead"), "An issue that came back"), promptSection(await product("product-manager"), "A story that came back")]) {
    assert.match(text, /Work Checker/);
    assert.match(text, /run the project's tests/);
  }
  assert.match(promptSection(await kanban("qa-lead"), "An issue that came back"), /You are in the issue's work/);
  for (const name of ["design-reviewer", "security-reviewer"]) {
    assert.match(promptSection(await kanban(name), "What wakes you"), /you are in the issue's work\. Run the project's tests with `bash`/, name);
  }
  assert.match(promptSection(await kanban("design-reviewer"), "What wakes you"), /issue you filed came back resolved\*\*[^\n]*`browser_navigate`/);
  assert.match(promptSection(await product("product-manager"), "A story that came back"), /You are in the story's work/);
  // The Work Checker: one job, the form of its answer starting with one line a lead can act on, and nothing changed.
  const checker = await kanban("work-checker");
  assert.match(checker, /```\nAnswer: <met \| not met>/);
  assert.match(checker, /You change no file/);
  assert.match(checker, /run nothing that changes the folder or the repository/);
  assert.match(checker, /A page is met in the browser tools/);
});

test("a project with no test command yet is checked on its points: the Work Checker says none found, and each creator knows what that means", async () => {
  const checker = await kanban("work-checker");
  assert.match(/```\nAnswer: [^\n]*/.exec(checker)[0], /tests <pass \| fail \| none found>/);
  assert.match(checker, /`none found` when/);
  assert.match(promptSection(await kanban("architect"), "A ticket that came back"), /none found/);
  assert.match(promptSection(await kanban("qa-lead"), "An issue that came back"), /none found/);
  assert.match(promptSection(await kanban("developer"), "What wakes you"), /none found/);
});

// The check that a ticket kept the earlier tests counts only assertions taken out, against the base the work was cut
// from, exempts the behaviour the ticket asks to change, and says which assertion, so the teams can put it back.
test("a creator's review counts the earlier tests' assertions the work took out, against its base, and the documentation it made untrue", async () => {
  const checker = await kanban("work-checker");
  assert.match(checker, /git diff <base>\.\.\.HEAD -- '\*test\*' \| grep '\^-\[\^-\]' \| grep -E 'assert\|expect' \| head -n 100/);
  assert.match(checker, /unless it asserts the behaviour the ticket's `Accepted when` asks to change/);
  const answer = promptSection(checker, "Your answer");
  assert.match(answer, /^Assertions: <none taken out \| no base \| each one taken out, by file and line, and whether the ticket asks for that change>$/m);
  assert.match(answer, /^Documentation: <true to the change \| no base \| each sentence the change made untrue, by file and line>$/m);
  assert.match(promptSection(await kanban("architect"), "A ticket that came back"), /the `Base:` line of your first message/);
  const back = promptSection(await product("product-manager"), "A story that came back");
  assert.match(back, /the `Base:` line/);
  assert.match(back, /names each assertion taken out by its file and line/);
  assert.match(back, /names each untrue sentence by its file and line/);
});

test("a team that commits takes away what does not belong with mv, never rm", async () => {
  for (const name of ["coder", "test-writer", "technical-writer", "merger"]) {
    const text = await kanban(name);
    assert.match(text, /mv <path> "\$TMPDIR"\//, `${name}: how a file that does not belong is taken away`);
    assert.doesNotMatch(text, /\brm -r/, name);
  }
});

test("the human of a board is the person in every team's prompt", async () => {
  for (const { file, text } of await teamAgents()) assert.doesNotMatch(text, /\b(a person|the user) rejected\b|\bYou \(the person\)|created by You\b/, file);
  const questions = promptSection(await product("product-manager"), "A story with questions");
  assert.match(questions, /The person sent back what was built, saying what does not work yet/);
});

test("paths in briefs are from the project's root, and every collaborator that reads the project is told it is the folder it is in", async () => {
  assert.match(promptSection(await kanban("board-lead"), "Asking a collaborator"), /^Where: <[^>]*from the project's root[^>]*>$/m);
  assert.match(await kanban("development-planner"), /never an absolute path: every team works in its own copy of the project/);
  let collaborators = 0;
  for (const { file, agent, text, lead } of await teamAgents()) {
    if (lead || !agent.tools.includes("vendor/deepseek-harness/files/read.json") || !file.includes("/kanban/")) continue;
    collaborators += 1;
    const place = promptSection(text, "Where you work");
    assert.ok(place, `${file}: its prompt says where it works`);
    assert.ok(text.indexOf("# Where you work") < text.indexOf("# How you work"), `${file}: before how it works`);
    assert.match(place, /The project is the folder you are in\. Every path of your brief is inside it, from the project's root\./, file);
    assert.match(place, /Never look for the project anywhere else, and never copy or unpack files into your folder from elsewhere/, file);
    // The fallback for an absolute path the board missed says which part to keep.
    assert.match(place, /A path of your brief that starts outside your folder: keep only the part after the project's folder name, and read it from the folder you are in\./, file);
  }
  assert.ok(collaborators >= 12, `${collaborators} collaborators read the project`);
  // A collaborator works in its lead's folder: no lead hands it a folder, and no collaborator expects one.
  for (const name of await kanbanNames()) {
    const text = await kanban(name);
    assert.doesNotMatch(text, /^\s*Folder: </m, `${name}: a brief form with a folder`);
    assert.doesNotMatch(text, /[Gg]iv(e|ing) it the folder/, `${name}: a folder handed to a collaborator`);
  }
  for (const name of ["work-checker", "coder", "code-scout"]) {
    assert.doesNotMatch(/^1\. [^\n]*/m.exec(promptSection(await kanban(name), "How you work"))[0], /\bfolder,/, `${name} reads no folder from its brief`);
  }
});

test("a page served only by a server on this computer is not opened: the checks say so, and the boards' README names the option", async () => {
  for (const name of ["test-writer", "design-reviewer", "work-checker"]) assert.match(await kanban(name), /`localhost`/, name);
  assert.match(await read("boards/littlewhale/README.md"), /`browserLocalOrigins`/);
});

// What the earlier Self-Improvement workflow learned on a small model, kept as rules of the teams that took its
// place (docs/self-improvement.md, and the Viability team): a problem is one somebody has, tried and shown; a chosen
// behaviour is no bug; a change passes the tests as they were; and proposing nothing is a right answer.
test("the Product and Viability teams keep the earlier Self-Improvement's lessons as rules", async () => {
  const technical = await product("technical-product-manager");
  const find = promptSection(technical, "Find");
  assert.match(find, /A suspicion is not a finding/);
  assert.match(find, /Not findings: a missing test/);
  assert.match(find, /a harm that is told but not shown is not a finding/);
  assert.match(find, /A function that fails only on a value its callers never pass is not a bug/);
  const steps = promptSection(technical, "How you work");
  assert.match(steps, /when an existing test asserts today's behavior, or the module's `README\.md` states it, it was chosen, and it is not a bug/);
  assert.match(steps, /When the original does the same as your line, it is kept on purpose/);
  assert.match(technical, /When in doubt, it is not a finding/);
  const good = promptSection(await product("product-manager"), "A good story");
  assert.match(good, /the harm a person meets; the line that goes wrong; and the caller that really hands that line its value/);
  assert.match(good, /When in doubt, it is not a good story\. Proposing none is a right answer\./);
  assert.match(good, /A story whose only change is a test, or a check of something that works today, protects nothing/);
  // The reviewing team asks the same three questions of every story, each of the collaborator whose job it is.
  const problem = await kanban("problem-checker");
  assert.match(problem, /A value that nothing outside can send is no problem/);
  assert.match(problem, /A surprising output you cannot explain is not a fault yet/);
  const intent = await kanban("intent-checker");
  assert.match(intent, /a test that asserts the behaviour as it is today/);
  assert.match(intent, /`grep` with the pattern `\(\?i\)ported from`/);
  assert.match(intent, /An original you could not find, say so; never guess what it does/);
  assert.match(await kanban("value-checker"), /A test, a check, or a change that no person would notice is missed by nobody/);
});

// A small model trusts what a collaborator's tool says of it over its own prompt: the Technical Product Manager's item
// says bugs only, as its prompt does.
test("the Technical Product Manager's item says it brings bugs only, each with the line that goes wrong and what shows it", async () => {
  const item = JSON.parse(await read("agents/littlewhale/self-improvement/technical-product-manager.json"));
  for (const field of ["description", "toolDescription"]) {
    assert.doesNotMatch(item[field], /improvement/, field);
    assert.match(item[field], /bugs/, field);
    assert.match(item[field], /the line that goes wrong/, field);
  }
});

// What the third live run showed (the findings of kanban-tests/3): the page every check passed did not run for the
// person, who opened its file; the checkers' browser serves the folder as a web server would, so a module loads there.
const OPENED = /^Opened: <from the file system \| served by <the command that serves it>>$/m;
/** The one command a checker runs on a page opened from the file system, as every prompt that makes the check gives it. */
const FILE_PAGE_GREP = "`grep -nE 'type=.?module|^[[:space:]]*import[[:space:]{*]|import\\(|fetch\\(' <the page> <each script it loads>`";
const FILE_PAGE_PATTERN = FILE_PAGE_GREP.slice("`grep -nE '".length, FILE_PAGE_GREP.indexOf("' <the page>"));
/** Each checker's procedure, and how its prompt names a fault. */
const FILE_PAGE_CHECKERS = [
  { name: "test-writer", step: /Then make the check of "What your browser is"/, fault: "a check not as expected", opened: "your brief" },
  { name: "design-reviewer", step: /then the check of "What your browser is"/, fault: "a difference for the issue", opened: "the design note" },
  { name: "work-checker", step: /then the check of "What your browser is"/, fault: "one more point, not met", opened: "your brief" },
];

test("the design says how a page is opened, and every ticket that makes the page carries it", async () => {
  const architect = await kanban("architect");
  const note = /```\nStory: [\s\S]*?```/.exec(architect)[0];
  assert.match(note, /^Opened: <from Design Adviser, when a person sees a page: how it is opened>$/m);
  assert.match(architect, /Leave out the lines of an adviser you did not ask, and `Opened` when no person sees a page/);
  // The adviser says how the page is opened, and nothing of how to code it.
  const adviser = await kanban("design-adviser");
  assert.match(promptSection(adviser, "Your answer"), OPENED);
  assert.match(promptSection(adviser, "Rules"), /Say how the page is opened, from what the story asks: with no server, from the file system\./);
  assert.doesNotMatch(adviser, /type="module"|`import`|`fetch`/);
  // The planner puts the line in the Accepted when of each ticket that makes or changes the page; QA meets the page so.
  assert.match(promptSection(await kanban("development-planner"), "Your answer"), /When the design note's `Opened` line says how a person opens the page, each ticket that makes or changes the page says it in its `Accepted when`/);
  assert.match(promptSection(await kanban("qa-planner"), "How you work"), /the design note's `Opened` line/);
});

test("whoever builds a page opened from the file system builds it with classic scripts, tested with node:vm", async () => {
  // Measured: a small model builds a page as modules unless told, and a page opened from its file then does not run.
  const coder = promptSection(await kanban("coder"), "Rules");
  assert.ok(coder.includes("When the brief's `Opened` says the page is opened from the file system, a browser refuses modules and reading a file beside it: write classic scripts that put what they offer on one global object (`globalThis.<Name> = { ... }`), with no `type=\"module\"`, no `import` or `export`, and no `fetch` of a file beside the page."), "the Coder's classic-scripts rule");
  assert.ok(coder.includes("A unit test loads such a script with `node:vm` (`vm.runInNewContext(<the file's text>, context)`) and calls `context.<Name>`."), "the Coder's node:vm test");
  // The Coder learns how the page is opened from its brief, which the Developer fills from the ticket.
  assert.match(promptSection(await kanban("developer"), "How you work"), /^\s*Opened: <how a person opens the page, as the ticket's `Accepted when` or the design note's `Opened` line says> \| no page$/m);
  // Nobody on the way says otherwise.
  for (const name of ["code-scout", "development-planner"]) assert.doesNotMatch(await kanban(name), /type="module"|`import`|`export`|ES module/, name);
});

test("the page checkers know their browser serves the folder, and check by reading what it cannot show", async () => {
  for (const { name, step, fault, opened } of FILE_PAGE_CHECKERS) {
    const text = await kanban(name);
    assert.match(promptSection(text, "How you work"), step, `${name}: its procedure makes the check`);
    const browser = promptSection(text, "What your browser is");
    assert.ok(browser, `${name}: its prompt says what its browser is`);
    assert.match(browser, /serves the files of your folder as a web server would/, name);
    assert.match(browser, /can still be dead for a person who opens its file/, name);
    assert.ok(browser.includes(`the \`Opened\` line of ${opened}, else the project's \`README.md\``), name);
    assert.match(browser, /When neither names a command that serves it, the page is opened from the file system/, name);
    assert.ok(browser.includes(`Opened from the file system: run ${FILE_PAGE_GREP}.`), `${name}: the exact command`);
    assert.ok(browser.includes(`Each line found is a fault of the product, ${fault}: "the page does not run when opened from the file system: <the line found, with its file and number>"`), name);
    assert.match(browser, /A `fetch\(` of an `http:\/\/` or `https:\/\/` address is not a fault/, name);
    // A served page has no fault here: the page that presents the story names its command.
    assert.match(browser, /Served by a command: nothing more to check here/, name);
    assert.doesNotMatch(browser, /must name the command/, name);
    // The one check made by reading is said where reading the source is otherwise refused.
    assert.match(promptSection(text, "Rules"), /Read a page's source only for the check of "What your browser is"/, name);
  }
  // Every lead that briefs a checker passes the design note's line on, and QA sorts that fault as the product's.
  assert.match(promptSection(await kanban("architect"), "A ticket that came back"), /the design note's `Opened` line when it has one/);
  assert.match(promptSection(await kanban("developer"), "What wakes you"), /the design note's `Opened` line when it has one/);
  const qa = await kanban("qa-lead");
  assert.match(promptSection(qa, "How you work"), /the design note's `Opened` line when it has one/);
  assert.match(promptSection(qa, "An issue that came back"), /the design note's `Opened` line when it has one/);
  assert.match(promptSection(qa, "How you work"), /A page that does not run when opened from the file system is the product's fault/);
});

test("the checkers' command finds what a page opened from a file cannot run, and not the words that look like it", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "file-page-"));
  try {
    const lines = [
      ["<style>@import url(\"a.css\"); .x { color: red !important; }</style>", false],
      ["<p>Import your stars, then export them.</p>", false],
      ["<script src=\"galaxy.js\"></script>", false],
      ["<script type=\"module\" src=\"galaxy.js\"></script>", true],
      ["<script type=module>", true],
      ["  import { add } from \"./galaxy.js\";", true],
      ["  import \"./side.js\";", true],
      ["  import * as G from \"./g.js\";", true],
      ["  const more = await import(\"./more.js\");", true],
      ["  fetch(\"stars.json\");", true],
    ];
    const page = join(dir, "index.html");
    await writeFile(page, `${lines.map(([line]) => line).join("\n")}\n`);
    let found = "";
    try { found = execFileSync("grep", ["-nE", FILE_PAGE_PATTERN, page], { encoding: "utf8" }); } catch (error) { found = error.stdout ?? ""; }
    const numbers = found.split("\n").filter(Boolean).map((line) => Number(line.split(":")[0]));
    assert.deepEqual(numbers, lines.flatMap(([, fault], index) => (fault ? [index + 1] : [])));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the technical writer writes how a page is really opened, from the design note, checked against its source", async () => {
  const writer = promptSection(await kanban("technical-writer"), "Rules");
  assert.match(writer, /How a person opens a page is the design note's `Opened` line, never from habit/);
  assert.ok(writer.includes(`Opened from the file system: before you write it, run ${FILE_PAGE_GREP}`));
  assert.match(writer, /each line found, but a `fetch\(` of an `http:\/\/` or `https:\/\/` address, is a fault: `ticket_ask` with the line, its file and number/);
  assert.match(writer, /Served by a command: the page names that command/);
});

test("the boards' guide says what the checkers' browser is, and what the teams check by reading instead", async () => {
  const guide = await read("docs/boards.md");
  assert.match(guide, /serves the files of the team's folder as a web server would/);
  assert.match(guide, /when it is opened from the file system, the Test Writer, the Designer, and the Work Checker read the page's source/);
  // What each does with a line found, as its prompt says (FILE_PAGE_CHECKERS' `fault`, and the QA Lead's weighing).
  assert.match(guide, /Each line found is a fault of the product: the Test Writer answers its point not met, and QA files it as an issue; the Designer puts it in the issue it files; the Work Checker answers it as a point not met to the creator that asked it, which reopens the task\./);
});

// What the runs of another team, read closely, showed of how a lead and its collaborators read each other's texts: a
// collaborator answers in its own form, at its form's length and in its form's slots, and skips what a sentence beside
// the form asks; a collaborator that is not told what it hands back takes its job to be making what it was asked about.

/** The lengths an answer form may state, in words. */
const NUMBER_WORDS = { ten: 10, fifteen: 15, twenty: 20, "twenty-five": 25, thirty: 30 };

/** Each team of the boards, from its swarm: the lead, launched first, and the collaborators it may ask. */
async function teams() {
  const byId = new Map((await teamAgents()).map((item) => [item.agent.id, item]));
  const found = [];
  for (const dir of ["kanban", "self-improvement"]) {
    for (const name of await readdir(new URL(`swarms/littlewhale/${dir}/`, root))) {
      const file = `swarms/littlewhale/${dir}/${name}`;
      const swarm = JSON.parse(await read(file));
      const lead = byId.get(swarm.agents.find((entry) => entry.startOnLaunch)?.agentId);
      if (!lead?.lead) continue;
      found.push({ file, lead, collaborators: (swarm.subagents?.agentIds ?? []).map((id) => byId.get(id)).filter(Boolean) });
    }
  }
  return found;
}

/** The longest answer a collaborator's form allows, in lines: Infinity when it takes the length its brief gives. */
function answerCap(text) {
  const answer = promptSection(text, "Your answer") ?? "";
  if (/the length the brief gives/.test(answer)) return Infinity;
  const match = /at most ([\w-]+) lines/i.exec(answer);
  return match ? (NUMBER_WORDS[match[1].toLowerCase()] ?? Number(match[1])) : Infinity;
}

/** A lead's own text cut into its items: a numbered or bulleted line, or a paragraph, with the lines indented under it. */
function items(text) {
  const found = [];
  for (const line of text.split("\n")) {
    if (/^\S/.test(line) || !found.length) found.push(line);
    else found[found.length - 1] += `\n${line}`;
  }
  return found;
}

/** The briefs a lead's text gives: each item whose first line speaks of a brief or its length and names a collaborator. */
function briefs(lead, collaborators) {
  return items(lead.own).flatMap((item) => {
    const first = item.split("\n")[0];
    if (!/\bbrief\b|\bLength\b/.test(first)) return [];
    return collaborators.filter(({ agent }) => first.includes(agent.name)).map((collaborator) => ({ item, collaborator }));
  });
}

/** The slots a brief's form gives: the shared brief's, and each `Name: <...>` line of the item's own forms. */
async function briefSlots(item) {
  const shared = /```([\s\S]*?)```/.exec(promptSection(await kanban("board-lead"), "Asking a collaborator"))[1];
  const forms = [shared, ...[...item.matchAll(/```([\s\S]*?)```/g)].map((match) => match[1])];
  return new Set(forms.flatMap((form) => [...form.matchAll(/^\s*([A-Z][\w ]*): /gm)].map((match) => match[1])));
}

/** The slots a collaborator's text reads from its brief by name. */
function slotsRead(text) {
  const patterns = [/the brief's `([A-Z][^`]*)`/g, /the brief's ([A-Z]\w+)/g, /the `([A-Z][^`]*)` line of your brief/g, /\bits `([A-Z][a-z]+(?: [a-z]+)*)`/g];
  return new Set(patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1])));
}

test("no collaborator's answer form caps its length below the length its lead's brief asks of it", async () => {
  let asked = 0;
  for (const { lead, collaborators } of await teams()) {
    for (const { item, collaborator } of briefs(lead, collaborators)) {
      const length = /`?Length`?:? at most (\d+) lines/.exec(item);
      if (!length) continue;
      asked += 1;
      const cap = answerCap(collaborator.own);
      assert.ok(cap >= Number(length[1]), `${lead.file} asks ${collaborator.agent.name} for at most ${length[1]} lines; its answer form allows ${cap}`);
    }
  }
  assert.ok(asked >= 6, `${asked} briefs state a length`);
});

test("the Developer team's lead gives each collaborator its brief in a form: a length, and every slot the collaborator reads", async () => {
  const team = (await teams()).find(({ file }) => file.endsWith("kanban/developer.json"));
  assert.ok(team, "the Developer team");
  const asked = briefs(team.lead, team.collaborators);
  for (const { agent, own } of team.collaborators) {
    const mine = asked.filter(({ collaborator }) => collaborator.agent === agent);
    assert.ok(mine.length, `the Developer asks ${agent.name}`);
    for (const { item } of mine) {
      assert.match(item, /Length: at most \d+ lines/, `the Developer's brief to ${agent.name} states its length`);
      const slots = await briefSlots(item);
      for (const slot of slotsRead(own)) assert.ok(slots.has(slot), `${agent.name} reads its brief's \`${slot}\`, which the Developer's brief to it has no line for`);
    }
  }
  // What a slot holds is said in the slot, never in a sentence beside the form.
  const prose = team.lead.own.replace(/```[\s\S]*?```/g, "");
  assert.doesNotMatch(prose, /`(Goal|Ticket|Where|Bring back|Length)` (names|holds|says|is)\b/, "a sentence beside the form says what a slot holds");
  // What the Developer asks Code Scout to find, each part has its slot in Code Scout's form.
  const scout = promptSection(await kanban("code-scout"), "Your answer");
  assert.match(promptSection(team.lead.own, "How you work"), /\*\*Ask Code Scout\*\*[^\n]*the test files beside them, the command that runs the tests, and the documentation/);
  assert.match(scout, /^Tests: <[^>\n]*the test files[^>\n]*the command that runs them/m);
  assert.match(scout, /^Documentation: </m);
});

// What a night of runs on a small model showed of its leads: a lead holds tools that keep notes and one that calls its
// team, and it took its note tools for tools that do the work: asked to list the project's files, it read its memory
// forty times; with a test to write, it wrote its progress to memory thirty-six times. A lead that was told what its
// note tools are, and which collaborator does each kind of work under the name it is launched with, sent the work on.

/** The tools a lead holds that keep notes, by the names a model calls them. */
const NOTE_TOOLS = { "vendor/deepseek-harness/planning/todo-write.json": "todo_write", "littlewhale/memory/memory-read.json": "memory_read", "littlewhale/memory/memory-write.json": "memory_write" };
const LAUNCH_TOOL = "littlewhale/agents/subagent.json";

test("a lead names a collaborator to launch only by the name its swarm launches it with", async () => {
  let named = 0;
  for (const { file, lead, collaborators } of await teams()) {
    const codes = new Set(collaborators.map(({ agent }) => agentCode(agent.name)));
    for (const [, code] of lead.own.matchAll(/"agent": "([^"]*)"/g)) {
      named += 1;
      assert.ok(codes.has(code), `${lead.file} launches "${code}", and ${file} lets it launch ${[...codes].join(", ")}`);
    }
  }
  assert.ok(named >= 7, `${named} collaborators named to launch`);
});

test("a lead that says its tools keep notes only holds those tools and the one that calls its team, and names every collaborator it can launch", async () => {
  const told = [];
  for (const { lead, collaborators } of await teams()) {
    const said = /^You have no tool that [^\n]*\. ((?:`\w+`(?:, | and )?)+) keep notes only: [^\n]*$/m.exec(lead.own);
    if (!said) continue;
    told.push(lead.agent.name);
    const notes = [...said[1].matchAll(/`(\w+)`/g)].map((match) => match[1]).sort();
    // What it says of its tools is true of its tools: the note tools it names are the ones it holds, and all it holds beside them calls its team.
    assert.deepEqual(notes, lead.agent.tools.filter((tool) => NOTE_TOOLS[tool]).map((tool) => NOTE_TOOLS[tool]).sort(), `${lead.file}: the note tools it names are the ones it holds`);
    assert.deepEqual(lead.agent.tools.filter((tool) => !NOTE_TOOLS[tool]), [LAUNCH_TOOL], `${lead.file}: beside its note tools it holds only the tool that calls its team`);
    // Each collaborator is named in that paragraph by the name it is launched with, so that the work has somewhere to go.
    for (const { agent } of collaborators) assert.ok(said[0].includes(`"agent": "${agentCode(agent.name)}"`), `${lead.file}: the paragraph names ${agent.name} as "${agentCode(agent.name)}"`);
  }
  // The leads whose runs showed it, and the one that holds the same tools before a story is designed.
  for (const name of ["Developer", "QA Lead", "Viability Lead"]) assert.ok(told.includes(name), `the ${name} is told what its note tools are`);
});

test("a lead that keeps a list of steps is told when to write it, not to keep writing it", async () => {
  for (const { lead } of await teams()) assert.doesNotMatch(lead.own, /`todo_write`[^\n.]*keep (them|it) current/, `${lead.file}: "keep them current" had a small model write its list forty times in a row`);
  assert.match(await kanban("developer"), /Write the steps with `todo_write`, once at the start and once after each step is done\./);
  assert.match(await kanban("qa-lead"), /Write them with `todo_write`, once now and once after each criterion is answered\./);
});

test("a collaborator that may answer blocked has a slot for what blocked it", async () => {
  let blockable = 0;
  for (const { file, own, lead } of await teamAgents()) {
    if (lead) continue;
    const form = /```([\s\S]*?)```/.exec(promptSection(own, "Your answer") ?? "")?.[1] ?? "";
    if (!/\bblocked\b/.test(form)) continue;
    blockable += 1;
    assert.match(form, /^Blocked: <[^\n]+\| none$/m, `${file}: its answer form says what blocked it`);
  }
  assert.ok(blockable >= 2, `${blockable} collaborators may answer blocked`);
});

test("every collaborator of the Developer team says what it hands back, and one with no tool that writes says it changes no file", async () => {
  const team = (await teams()).find(({ file }) => file.endsWith("kanban/developer.json"));
  for (const { file, agent, own } of team.collaborators) {
    assert.match(promptSection(own, "Your answer") ?? "", /```\n[A-Z][\w ]*: </, `${file}: its answer form`);
    const opening = own.trim().split("\n\n")[0];
    if (!WRITERS.some((path) => agent.tools.includes(path))) assert.match(opening, /\b[Yy]ou change no file\b/, `${file}: its opening says it changes no file`);
  }
});
