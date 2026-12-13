// The prompts of the Kanban boards' teams (prompts/littlewhale/agents/kanban/ and Self-Improvement's three product
// managers), read against what the board really gives their agents: the tools of each agent's item, the commit
// author and trailer of a call's first message, and the tickets the board links and wakes.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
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

test("a lead that files issues files one for all its faults, since the board makes its ticket wait on the first only", async () => {
  for (const name of ["qa-lead", "design-reviewer", "security-reviewer"]) {
    const text = await kanban(name);
    assert.doesNotMatch(text, /one issue per/, name);
    assert.match(text, /one issue with every/, name);
  }
});

test("a retaken reviewing ticket brings in the branch its folder was cut from, where the issues' fixes were merged", async () => {
  for (const name of ["qa-lead", "design-reviewer", "security-reviewer"]) assert.match(await kanban(name), /the branch your folder was cut from/, name);
  assert.match(await kanban("test-writer"), /git merge --no-ff --no-commit <the branch>/);
  // An issue that came back is judged on its notes; the retaken QA ticket runs the real test again.
  assert.doesNotMatch(promptSection(await kanban("qa-lead"), "An issue that came back"), /Test Writer/);
});

test("the Architect makes the security task wait for the code, checks a story's size before it creates, and resumes without duplicates", async () => {
  const text = await kanban("architect");
  assert.match(text, /a `security` task when Security Adviser said one is needed, depending on the development tasks/);
  const step = /5\. \*\*Ask Development Planner\*\*[^\n]*/.exec(text)[0];
  assert.ok(step.indexOf("more than eight") < step.indexOf("ticket_create"), "the size check comes before any ticket is created");
  assert.match(text, /create nothing more/, "a story that cannot be done stops the Architect creating");
  for (const name of ["architect", "developer"]) assert.match(await kanban(name), /do only what is left/, `${name} resumes`);
});

test("every agent that creates tickets knows what to do with their merge tickets", async () => {
  for (const name of ["architect", "developer", "qa-lead", "design-reviewer", "security-reviewer"]) assert.match(await kanban(name), /merge ticket/i, name);
  assert.match(await product("product-manager"), /merge ticket/i);
});

test("the Developer tells a review's rejection from an answer by the notes, as its message does not say which", async () => {
  const wakes = promptSection(await kanban("developer"), "What wakes you");
  assert.doesNotMatch(wakes, /says which of these/);
  assert.match(wakes, /`reject`[^\n]*question|question[^\n]*`reject`/);
});

test("the Product Manager reopens a story the person rejected for what does not work yet, and checks a story on its branch", async () => {
  assert.match(promptSection(await product("product-manager"), "A rejected story"), /does not work yet/);
  assert.match(promptSection(await product("technical-product-manager"), "Verify"), /base branch/);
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
