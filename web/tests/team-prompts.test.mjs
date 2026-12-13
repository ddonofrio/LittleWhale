// The prompts of the Kanban boards' teams (prompts/littlewhale/agents/kanban/ and Self-Improvement's three product
// managers), read against what the board really gives their agents: the tools of each agent's item, the commit
// author and trailer of a call's first message, and the tickets the board links and wakes.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { KIND_TEXT } from "../board-messages.mjs";
import { TOOL_NAMES as BOARD_TOOLS } from "../board-tools.mjs";
import { promptSection } from "../public/agent.js";

const root = new URL("../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const KANBAN = "prompts/littlewhale/agents/kanban/";
const PRODUCT = ["product-manager", "junior-product-manager", "technical-product-manager"];

/** A prompt file's text, without its front matter. */
const body = async (path) => (await read(`prompts/${path}`)).replace(/^---\n[\s\S]*?\n---\n/, "");
const kanban = (name) => body(`littlewhale/agents/kanban/${name}.md`);
const product = (name) => body(`littlewhale/agents/self-improvement/${name}.md`);

/** The team agents: each item, and the text its prompts add. */
async function teamAgents() {
  const files = [...(await readdir(new URL("agents/littlewhale/kanban/", root))).map((name) => `agents/littlewhale/kanban/${name}`), ...PRODUCT.map((name) => `agents/littlewhale/self-improvement/${name}.json`)];
  return Promise.all(files.map(async (file) => {
    const agent = JSON.parse(await read(file));
    const texts = await Promise.all(agent.prompts.map(async (prompt) => (prompt.section ? promptSection(await body(prompt.path), prompt.section) : body(prompt.path))));
    return { file, agent, text: texts.join("\n") };
  }));
}

test("a team's prompt names only tools its agent has: the board's when it takes the board's section, else its item's", async () => {
  const ids = new Map();
  for (const path of await toolPaths()) ids.set(path, JSON.parse(await read(`tools/${path}`)).id);
  const known = new Set([...ids.values(), ...BOARD_TOOLS].filter((id) => typeof id === "string"));
  for (const { file, agent, text } of await teamAgents()) {
    const has = new Set(agent.tools.map((path) => ids.get(path)));
    if (agent.prompts.some((prompt) => prompt.section === "Your board")) for (const name of BOARD_TOOLS) has.add(name);
    const named = [...text.matchAll(/`([a-z_]+)`/g)].map((match) => match[1]).filter((name) => known.has(name));
    for (const name of new Set(named)) assert.ok(has.has(name), `${file}: its prompt names \`${name}\`, which it does not have`);
  }
});

/** Every tool file of the library, as an agent's item names it. */
async function toolPaths(dir = "") {
  const paths = [];
  for (const entry of await readdir(new URL(`tools/${dir}`, root), { withFileTypes: true })) {
    if (entry.isDirectory()) paths.push(...(await toolPaths(`${dir}${entry.name}/`)));
    else if (entry.name.endsWith(".json")) paths.push(`${dir}${entry.name}`);
  }
  return paths;
}

test("every commit a team makes carries the author and trailer its call's first message names", async () => {
  for (const name of (await readdir(new URL(KANBAN, root))).map((file) => file.replace(/\.md$/, ""))) {
    const text = await kanban(name);
    for (const line of text.split("\n").filter((item) => /`git commit\b/.test(item))) assert.match(line, /--author="<[^>]+>"/, `${name}: ${line.trim()}`);
    assert.doesNotMatch(text, /never set the commit's author/, `${name}: it may set the author it is given`);
  }
  // The helpers that commit learn the author and trailer from their lead's brief.
  assert.match(await kanban("developer"), /\n\s*Author: <[^\n]*\n\s*Trailer: </, "the Developer's brief to the Coder");
  assert.match(await kanban("qa-lead"), /Author: <[^\n]*\n\s*Trailer: </, "the QA Lead's brief to the Test Writer");
});

test("a prompt that commits with the brief's Trailer leaves it out when the Trailer is none, as the message says when there is none", async () => {
  for (const name of (await readdir(new URL(KANBAN, root))).map((file) => file.replace(/\.md$/, ""))) {
    const text = await kanban(name);
    if (!/git commit[^\n]*-m "<the (brief's )?[Tt]railer/.test(text)) continue;
    assert.match(text, /[Ll]eave out the second `-m` when (the brief's Trailer|its Trailer line) is `none`/, name);
    assert.doesNotMatch(text, /no trailer/, name);
  }
});

test("a lead that files issues files one for all its faults, then its note and its verdict, and checks again only what failed when the ticket comes back", async () => {
  for (const name of ["qa-lead", "design-reviewer", "security-reviewer"]) {
    const text = await kanban(name);
    assert.doesNotMatch(text, /one issue per/, name);
    assert.match(text, /one issue with every/, name);
    // Filing an issue no longer ends the work: issues first, then the note, then the verdict.
    assert.doesNotMatch(text, /give no `ticket_finish` after it/, name);
    const filed = /[Ff]ile the issue first[^\n]*\n[^\n]*Then `ticket_finish` with `advance`, its note/.exec(text);
    assert.ok(filed, `${name}: the issue first, then the note and the verdict`);
    assert.match(text, /the board makes this ticket wait for the issue and brings it back to you when it is done/, name);
    // An issue's dependencies are tickets that exist: never the id it is about to get.
    assert.match(text, /An issue depends on no ticket, unless a ticket that already exists must be merged first/, name);
    // The ticket that comes back is checked again where it failed, not from the start.
    assert.match(promptSection(text, "What wakes you"), /check again only what failed then/, name);
  }
  assert.match(promptSection(await kanban("qa-lead"), "What wakes you"), /check again only what failed then, in the page/);
  assert.match(promptSection(await kanban("board-lead"), "Your board"), /the ids of tickets that already exist/);
});

test("a retaken ticket is checked on the folder the board brought up to date: no prompt merges the base itself", async () => {
  // The board brings a ticket's branch up to date with the branch it was cut from before each call, and its first
  // message says so; a checker that merged in the person's directory could change what is not its own.
  for (const name of ["test-writer", "design-reviewer", "security-reviewer"]) assert.doesNotMatch(await kanban(name), /`git merge [-<]/, name);
  assert.doesNotMatch(await kanban("qa-lead"), /update the folder/);
  // A folder that could not be brought up to date: a conflict goes to the ticket's creator; changes not committed
  // (a lead that resumes its own unfinished work) are finished and committed, and the next call updates the folder.
  const board = promptSection(await kanban("board-lead"), "Your board");
  assert.match(board, /could not be brought up to date because it conflicts with your commits, `ticket_ask`/);
  assert.match(board, /because it holds changes not committed[^\n]*go on[^\n]*commit/);
  assert.doesNotMatch(board, /could not be brought up to date, `ticket_ask`/);
  // An issue that came back is judged on its notes; the retaken QA ticket runs the real test again.
  assert.doesNotMatch(promptSection(await kanban("qa-lead"), "An issue that came back"), /Test Writer/);
});

test("the Architect makes the security task wait for the code, checks a story's size before it creates, and resumes without duplicates", async () => {
  const text = await kanban("architect");
  assert.match(text, /a `security` task when Security Adviser said one is needed, depending on the development tasks/);
  const step = /5\. \*\*Ask Development Planner\*\*[^\n]*/.exec(text)[0];
  assert.ok(step.indexOf("more than eight") < step.indexOf("ticket_create"), "the size check comes before any ticket is created");
  assert.match(text, /Create nothing more/, "a story that cannot be done stops the Architect creating");
  assert.match(text, /`ticket_finish` with `reject`, `on` `parent`/, "and sends the story back to its creator");
  for (const name of ["architect", "developer"]) assert.match(await kanban(name), /do only what is left/, `${name} resumes`);
});

test("every agent that creates tickets knows what to do with their merge tickets", async () => {
  for (const name of ["architect", "developer", "qa-lead", "design-reviewer", "security-reviewer"]) assert.match(await kanban(name), /merge ticket/i, name);
  assert.match(await product("product-manager"), /merge ticket/i);
});

test("the Developer tells a review's rejection from the answer to its question, as its first message says which", async () => {
  const wakes = promptSection(await kanban("developer"), "What wakes you");
  assert.match(wakes, /\*\*Your ticket came back to you after a review\*\*/);
  assert.match(wakes, /\*\*The answer to your question\*\*/);
});

test("the Product Manager reopens a story the person rejected for what does not work yet, and checks a story on its branch", async () => {
  assert.match(promptSection(await product("product-manager"), "A rejected story"), /does not work yet/);
  assert.match(promptSection(await product("technical-product-manager"), "Verify"), /story's work/);
});

test("answer forms hold placeholders, not example values, and one form per task", async () => {
  const files = [...(await readdir(new URL(KANBAN, root))).map((file) => `littlewhale/agents/kanban/${file}`), ...PRODUCT.map((name) => `littlewhale/agents/self-improvement/${name}.md`)];
  for (const path of files) {
    for (const block of (await body(path)).match(/```[\s\S]*?```/g) ?? []) assert.doesNotMatch(block, /such as "/, `${path}: ${block}`);
  }
  assert.doesNotMatch(await product("technical-product-manager"), /findings \| Verified/);
});

test("the shared lead file names the items that take it, in plain words", async () => {
  const source = /^source: (.*)$/m.exec(await read(`${KANBAN}board-lead.md`))[1];
  assert.doesNotMatch(source, /\*/);
  assert.match(source, /agents\/littlewhale\/self-improvement\/product-manager\.json/);
});

// What wakes a team is said in the second line of its call's first message (board-messages.mjs `KIND_TEXT`): every
// case a prompt's "What wakes you" names in bold is one the board sends, in its words.
test("each case of a prompt's \"What wakes you\" is a kind of call the board's first message names, in the same words", async () => {
  const ticket = (type) => ({ id: "T-1", type });
  const kinds = [
    KIND_TEXT.take(ticket("story")), KIND_TEXT.reviewed(ticket("development")), KIND_TEXT.answered(ticket("development")), KIND_TEXT.idle(),
    ...["story", "issue", "development"].flatMap((type) => [KIND_TEXT.resolved(ticket(type)), KIND_TEXT.feedback(ticket(type)), KIND_TEXT.merge(ticket("merge"), ticket(type))]),
  ].map((line) => line.split(":")[0]);
  let seen = 0;
  for (const { file, text } of await teamAgents()) {
    const section = text.split(/^# What wakes you$/m)[1]?.split(/^# /m)[0];
    if (!section) continue;
    for (const [, phrase] of section.matchAll(/^- \*\*([^*]+)\*\*/gm)) {
      seen += 1;
      assert.ok(kinds.includes(phrase.replace(/:$/, "")), `${file}: "${phrase}" is not a kind of call the board names (${kinds.join(" | ")})`);
    }
  }
  assert.ok(seen >= 20, `the prompts name ${seen} cases`);
});

// What the first live run of the Software development board on a small model showed (the findings of kanban-tests/1).

/** A team agent's item and composed prompt, by the name its item gives. */
async function teamAgent(name) {
  const found = (await teamAgents()).find(({ agent }) => agent.name === name);
  assert.ok(found, `${name} is a team agent`);
  return found;
}

/** The browser tools a QA or design check meets a page with: open it, read it, click, type, drag, press a key, and ask it what is not text. */
const BROWSER_TOOLS = ["browser_navigate", "browser_snapshot", "browser_click", "browser_type", "browser_drag", "browser_press_key", "browser_evaluate"];

/** The agents that meet a page: QA's and the designer's checks, and the creator's review of what they checked. */
const PAGE_CHECKERS = ["Test Writer", "Design Reviewer", "Work Checker"];

test("the Test Writer, the Design Reviewer, and the Work Checker have the browser tools to meet a page and ask it, and no screenshot", async () => {
  const ids = new Map();
  for (const path of await toolPaths()) ids.set(path, JSON.parse(await read(`tools/${path}`)).id);
  for (const name of PAGE_CHECKERS) {
    const { agent, text } = await teamAgent(name);
    const browser = agent.tools.map((path) => ids.get(path)).filter((id) => typeof id === "string" && id.startsWith("browser_"));
    assert.deepEqual(browser.sort(), [...BROWSER_TOOLS].sort(), `${name}: exactly the browser tools a check needs`);
    assert.match(text, /`browser_navigate`/, `${name}: its prompt says how a page is opened`);
    assert.match(text, /A page is met in the browser tools/, name);
    assert.match(text, /reads a page's source or text from a file is not an end-to-end test/, name);
    assert.match(text, /Never install or download a browser, a package, or a test runner/, name);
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

test("QA passes a ticket only on checks that were done in the page, step by step, and commits a test only where the project has a runner", async () => {
  const lead = await kanban("qa-lead");
  assert.match(lead, /reads a page's source or text from a file is not an end-to-end test and does not pass a QA ticket/);
  assert.match(lead, /step by step/);
  assert.match(lead, /Never advance a ticket whose check was not done/);
  assert.match(lead, /`ticket_ask`/, "what the tools cannot check goes back to the ticket's creator");
  assert.match(lead, /end-to-end runner/);
  assert.match(await kanban("test-writer"), /only when the project already has an end-to-end runner/);
  // What the Architect asks of QA: what to do and what must be seen, in the page, never a file or a runner.
  const plan = /```\nAnswer: <how many> QA tasks[\s\S]*?```/.exec(await kanban("qa-planner"))[0];
  assert.match(plan, /step by step/);
  assert.doesNotMatch(plan, /test file|runner|folder of the end-to-end tests/);
  assert.match(await kanban("qa-planner"), /does not ask for a test file, a runner, or a folder/);
  assert.match(await kanban("architect"), /does not ask for a test file, a runner, or a folder/);
});

test("a creator reviews a ticket that came back in its work: it has the tests run and each Done when checked, and approves what was seen", async () => {
  const architect = promptSection(await kanban("architect"), "A ticket that came back");
  assert.match(architect, /You are in the work/);
  assert.match(architect, /Work Checker/);
  assert.doesNotMatch(architect, /Project Reader/, "the reader that cannot run anything does not check work");
  for (const text of [architect, await kanban("developer"), promptSection(await kanban("qa-lead"), "An issue that came back")]) {
    assert.match(text, /Work Checker/);
    assert.match(text, /run the project's tests/);
  }
  for (const name of ["design-reviewer", "security-reviewer"]) assert.match(await kanban(name), /you are in the issue's work/i, name);
  assert.match(promptSection(await product("product-manager"), "A story that came back"), /You are in the story's work/);
  // The Work Checker: one job, the form of its answer starting with one line a lead can act on.
  const checker = await kanban("work-checker");
  assert.match(checker, /```\nAnswer: <met \| not met>/);
  assert.match(checker, /You change no file/);
});

test("every lead's logbook keeps what stays true about how to work here, never what the project has today", async () => {
  let leads = 0;
  for (const { file, agent, text } of await teamAgents()) {
    if (!agent.prompts.some((prompt) => prompt.section === "Your team's logbook")) continue;
    leads += 1;
    assert.match(text, /what will still be true next month about how to work here/, file);
    assert.match(text, /nothing about what the project has or lacks today/, file);
  }
  assert.ok(leads >= 10, `${leads} leads keep a logbook`);
});

test("a creator that cancels names the tickets that fall with it in `also`, and writes only what a tool's answer confirmed", async () => {
  const creators = [...["architect", "developer", "qa-lead", "design-reviewer", "security-reviewer"].map(kanban), product("product-manager")];
  for (const text of await Promise.all(creators)) {
    assert.match(text, /`cancel` takes `also`, the other tickets you created that fall with this one/);
    assert.match(text, /only what a tool's answer confirmed/);
  }
});

test("a team that commits knows its verdict waits for a clean folder, and where scratch goes", async () => {
  for (const name of ["developer", "qa-lead", "technical-writer", "merger"]) {
    assert.match(await kanban(name), /`ticket_finish` with `advance` is refused while anything in the work folder is not committed: [^\n]*commit what belongs[^\n]*`mv <path> "\$TMPDIR"\/`/, `${name}: what to do when it is refused`);
  }
  for (const name of ["coder", "test-writer", "technical-writer", "merger"]) {
    const text = await kanban(name);
    assert.match(text, /mv <path> "\$TMPDIR"\//, `${name}: how a file that does not belong is taken away`);
    assert.doesNotMatch(text, /\brm -r/, name);
  }
});

test("the human of a board is the person in every team's prompt", async () => {
  for (const { file, text } of await teamAgents()) assert.doesNotMatch(text, /\b(a person|the user) rejected\b|\bYou \(the person\)|created by You\b/, file);
  assert.match(promptSection(await product("product-manager"), "A rejected story"), /the person rejected what was built/);
});

test("paths on the board and in briefs are from the project's root, and every helper that reads the project is told it is the folder it is in", async () => {
  const board = promptSection(await kanban("board-lead"), "Your board");
  assert.match(board, /from the project's root/);
  assert.match(board, /never an absolute path: every team works in its own copy of the project/);
  assert.match(promptSection(await kanban("board-lead"), "Asking a helper"), /^Where: <[^>]*from the project's root[^>]*>$/m);
  assert.match(promptSection(await kanban("architect"), "A story to design"), /^Where: <[^>]*from the project's root[^>]*>$/m);
  for (const name of ["development-planner", "qa-planner"]) assert.match(await kanban(name), /never an absolute path: every team works in its own copy of the project/, name);
  assert.match(await kanban("developer"), /^\s*Files: <[^>]*from the project's root[^>]*>$/m, "the Developer's brief to the Coder");
  let helpers = 0;
  for (const { file, agent, text } of await teamAgents()) {
    const lead = agent.prompts.some((prompt) => prompt.section === "Your board");
    if (lead || !agent.tools.includes("vendor/deepseek-harness/files/read.json") || !file.includes("/kanban/")) continue;
    helpers += 1;
    const place = promptSection(text, "Where you work");
    assert.ok(place, `${file}: its prompt says where it works`);
    assert.ok(text.indexOf("# Where you work") < text.indexOf("# How you work"), `${file}: before how it works`);
    assert.match(place, /The project is the folder you are in\. Every path of your brief is inside it, from the project's root\./, file);
    assert.match(place, /Never look for the project anywhere else, and never copy or unpack files into your folder from elsewhere/, file);
    // The fallback for an absolute path the board missed says which part to keep.
    assert.match(place, /A path of your brief that starts outside your folder: keep only the part after the project's folder name, and read it from the folder you are in\./, file);
  }
  assert.ok(helpers >= 9, `${helpers} helpers read the project`);
  // A helper works in its lead's folder: no lead hands it a folder, and no helper expects one.
  for (const name of (await readdir(new URL(KANBAN, root))).map((file) => file.replace(/\.md$/, ""))) {
    const text = await kanban(name);
    assert.doesNotMatch(text, /^\s*Folder: </m, `${name}: a brief form with a folder`);
    assert.doesNotMatch(text, /[Gg]iv(e|ing) it the folder/, `${name}: a folder handed to a helper`);
  }
  for (const name of ["work-checker", "coder", "code-scout"]) {
    assert.doesNotMatch(/^1\. [^\n]*/m.exec(promptSection(await kanban(name), "How you work"))[0], /\bfolder,/, `${name} reads no folder from its brief`);
  }
});

// What a review of the first fixes of this wave found.

test("the project's end-to-end command reaches the Test Writer: the rules' table has its row, the QA Planner answers it, the Architect puts it on the QA task, the QA Lead passes it on", async () => {
  assert.match(await read("boards/littlewhale/rules/AGENTS.md"), /^\| End-to-end tests \| \(to be filled in\) \|$/m);
  const planner = await kanban("qa-planner");
  assert.match(/```\nAnswer: <how many> QA tasks[\s\S]*?```/.exec(planner)[0], /^E2E: <the command[^\n]*> \| none$/m);
  assert.match(planner, /End-to-end tests/, "the QA Planner looks for the command in the rules' table");
  assert.match(promptSection(await kanban("architect"), "A story to design"), /`E2E` line/);
  assert.match(promptSection(await kanban("qa-lead"), "How you work"), /`E2E` line/);
});

test("a page point of a ticket that came back is met in the browser by the Work Checker, never read from the source", async () => {
  const checker = await kanban("work-checker");
  assert.match(checker, /`browser_navigate`/);
  assert.match(checker, /A page is met in the browser tools/);
  assert.match(checker, /reads a page's source or text from a file/);
  assert.match(promptSection(await kanban("architect"), "A ticket that came back"), /in the page/, "the Architect asks for page points to be met in the page");
  assert.match(promptSection(await kanban("qa-lead"), "An issue that came back"), /in the page/);
});

test("the QA Lead has a branch for each way a check ends: blocked, not done, as expected, or a fault", async () => {
  const form = /```\nAnswer: [\s\S]*?```/.exec(await kanban("test-writer"))[0];
  assert.match(form, /^Answer: <checked \| blocked>: /m, "the Test Writer's first line says blocked");
  const steps = promptSection(await kanban("qa-lead"), "How you work");
  assert.match(steps, /first line says `blocked`/);
  assert.match(steps, /A check was not done[^\n]*once more[^\n]*\n[^\n]*`ticket_ask`|A check was not done[^\n]*once more[^\n]*`ticket_ask`/);
});

test("the creators' reviews and verifies run the tests and meet each point, and the Work Checker changes nothing", async () => {
  for (const name of ["design-reviewer", "security-reviewer"]) {
    const wakes = promptSection(await kanban(name), "What wakes you");
    assert.match(wakes, /you are in the issue's work[^\n]*run the project's tests with `bash`/i, name);
  }
  const design = promptSection(await kanban("design-reviewer"), "What wakes you");
  assert.match(design, /issue you filed came back resolved\*\*[^\n]*`browser_navigate`/);
  const steps = promptSection(await kanban("design-reviewer"), "How you work");
  assert.match(steps, /The tools here cannot do a step: `ticket_ask`/);
  assert.match(steps, /`advance` and a note: each step you did and what you saw, step by step/);
  assert.match(promptSection(await product("technical-product-manager"), "Verify"), /Run the project's tests once/);
  assert.match(promptSection(await product("product-manager"), "A story that came back"), /run the project's tests/);
  assert.match(await kanban("work-checker"), /run nothing that changes the folder or the repository/);
});

test("a project with no test command yet is checked on its points: the Work Checker says none found, and each creator knows what that means", async () => {
  const checker = await kanban("work-checker");
  assert.match(/```\nAnswer: [^\n]*/.exec(checker)[0], /tests <pass \| fail \| none found>/);
  assert.match(checker, /`none found` when/);
  assert.match(promptSection(await kanban("architect"), "A ticket that came back"), /none found/);
  assert.match(promptSection(await kanban("qa-lead"), "An issue that came back"), /none found/);
  assert.match(promptSection(await kanban("developer"), "What wakes you"), /none found/);
});

test("a page served only by a server on this computer is not opened: the checks say so, and the boards' README names the option", async () => {
  for (const name of ["test-writer", "qa-planner", "design-reviewer", "work-checker"]) assert.match(await kanban(name), /`localhost`/, name);
  assert.match(await read("boards/littlewhale/README.md"), /`browserLocalOrigins`/);
});

// What the earlier Self-Improvement workflow learned on a small model, kept as rules of the Product team that took its
// place (docs/self-improvement.md): bugs only, each with the line that goes wrong and the harm seen; a chosen behavior
// is no bug; a change passes the tests as they were; and proposing nothing is a right answer.
test("the Product team keeps the earlier Self-Improvement's lessons as rules", async () => {
  const manager = await product("product-manager");
  const technical = await product("technical-product-manager");
  const find = promptSection(technical, "Find");
  assert.match(find, /You look for bugs and nothing else/);
  assert.match(find, /Not findings: a missing test/);
  assert.match(find, /a harm that is told but not shown is not a finding/);
  assert.match(find, /an existing test asserts today's behavior[^\n]*chosen/);
  assert.match(find, /ported from another project[^\n]*original does the same/);
  assert.match(find, /Not findings:[^\n]*; code ported from another project that does what its original does;/, "each item of the list reads as a thing");
  assert.match(find, /When in doubt, it is not a finding/);
  assert.match(promptSection(technical, "Verify"), /the assertions the story took out of the tests that were there before it, each removed or rewritten\. Each one is not met/);
  const stories = promptSection(manager, "New stories");
  assert.doesNotMatch(stories, /points of improvement/, "the Technical Product Manager brings bugs, not improvements");
  assert.match(stories, /without the line that goes wrong/);
  assert.match(stories, /a harm that is told but not shown/);
  assert.match(stories, /When in doubt, drop it/);
  assert.match(stories, /a call that creates no story is a good outcome, not a failure/);
  assert.match(promptSection(manager, "A story that came back"), /no assertion of a test that was there before the story was removed or rewritten/);
});

// A small model trusts what a helper's tool says of it over its own prompt: the Technical Product Manager's item says
// bugs only, as its prompt does.
test("the Technical Product Manager's item says it brings bugs only, each with the line that goes wrong and what shows it", async () => {
  const item = JSON.parse(await read("agents/littlewhale/self-improvement/technical-product-manager.json"));
  for (const field of ["description", "toolDescription"]) {
    assert.doesNotMatch(item[field], /improvement/, field);
    assert.match(item[field], /bugs/, field);
    assert.match(item[field], /the line that goes wrong/, field);
  }
});

// The check that a story kept the earlier tests counts only assertions taken out, against the base the story was cut
// from, exempts the behavior the story asks to change, and says which assertion, so the teams can put it back.
test("a story's verify counts the earlier tests' assertions it took out, against its base, and the reopen names them", async () => {
  const technical = await product("technical-product-manager");
  const verify = promptSection(technical, "Verify");
  assert.match(verify, /the `Base:` line of your brief/);
  assert.match(verify, /git branch --show-current/, "a base that is the story's own branch is no base");
  assert.match(verify, /grep '\^-\[\^-\]' \| grep -E 'assert\|expect' \| head -n 100/);
  assert.doesNotMatch(verify, /grep "\^-" \| head -n 40/);
  assert.match(verify, /unless it asserts the behavior the story's `What` or `Done when` asks to change/);
  assert.match(promptSection(technical, "Your answer"), /^Assertions: <none taken out \| no base \| each one taken out, by file and line, and whether the story asks for that change>$/m);
  const manager = await product("product-manager");
  const back = promptSection(manager, "A story that came back");
  assert.match(back, /the `Base:` line/);
  assert.match(back, /names each assertion taken out by its file and line/);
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

test("the design says how a page is opened, and a page opened from the file system is designed for it", async () => {
  const architect = await kanban("architect");
  const note = /```\nDesign: [\s\S]*?```/.exec(architect)[0];
  assert.match(note, OPENED);
  assert.match(architect, /Leave out the lines of an adviser you did not ask, and `Opened` when no person sees the story's work in a browser/);
  assert.match(architect, /when the story does not say, a page with no server is opened from the file system/);
  assert.match(architect, /classic scripts, in the page or with `<script src>`: no `type="module"`, no `import`, and no `fetch` of a file beside it/);
  assert.match(architect, /a browser refuses those in a page opened from a file/);
  assert.match(architect, /When you asked Design Adviser, take its `Opened` line/);
  // The adviser says how the page is opened, and nothing of how to code it.
  const adviser = await kanban("design-adviser");
  assert.match(promptSection(adviser, "Your answer"), OPENED);
  assert.match(promptSection(adviser, "Rules"), /Say how the page is opened, from what the story asks: with no server, from the file system\./);
  assert.doesNotMatch(adviser, /type="module"|`import`|`fetch`/);
  // The planner makes the line a task's `Keep`, the one way a Coder learns it, and says how a unit test runs such a script.
  const planner = promptSection(await kanban("development-planner"), "Rules");
  assert.match(planner, /`Opened` line says from the file system, the page's scripts are classic, in the page or with `<script src>`: no `type="module"`, `import`, `export`, or `fetch` of a local file/);
  assert.match(planner, /Each task that makes or changes the page says so in its `Keep`/);
  assert.match(planner, /`globalThis\.<Name> = \{ \.\.\. \}`/);
  assert.match(planner, /its unit test runs the file with `node:vm` \(`vm\.runInNewContext\(<the file's text>, context\)`\) and calls `context\.<Name>`/);
  assert.match(promptSection(await kanban("qa-planner"), "How you work"), /the design note's `Opened` line/);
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
    // A served page has no fault here: its README is written by the docs task, after the checks.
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
  assert.match(writer, /Served by a command: the README names that command/);
});

test("the boards' guide says what the checkers' browser is, and what the teams check by reading instead", async () => {
  const guide = await read("docs/boards.md");
  assert.match(guide, /serves the files of the team's folder as a web server would/);
  assert.match(guide, /when it is opened from the file system, QA, the Designer, and the Architect's check read the page's source/);
  assert.match(guide, /and file each one as a fault/);
});
