// A Kanban board worked from one story to Merged on the real server and engine, every team played by the engine's
// scripted model: a copy of the predefined Software development board works in an empty directory; the person starts
// it and puts one story in Backlog through the API. Viability advances it; the Architect writes a design note,
// creates one development ticket, and advances; the Developer has its Coder write a file and its test in the
// ticket's worktree and commit them there under the OS sandbox; the peer review the board makes by itself is approved;
// the Architect, resumed on a branch of the context it created the ticket in, approves it, and the board
// fast-forwards it into the story's branch; the person approves the story, and it lands on the directory's branch.
// The scripted model answers by what each call's system prompt and first message say, so the test also shows that
// each team can tell which call it got. The test waits on the board's state alone: it reads the tickets route with
// the signature it last saw, every 100 ms, as the Web interface does (the route has no long poll); nothing waits on
// a fixed time for something to happen.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { call, lastUserText, say, startScriptedModel, systemText, toolNames, toolResults } from "../../../engine/testing/scripted-model/index.mjs";

const SERVER = fileURLToPath(new URL("../../server.mjs", import.meta.url));
/** The predefined Software development board, and the Coder its Developer launches. */
const SOFTWARE = "1e0a0240-0000-4000-8000-000000000001";
const CODER = "1e0a0200-0000-4000-8000-000000000011";
/** The OS sandbox under which the Coder commits is tested on macOS (engine/features/os-sandbox/e2e); elsewhere its shell may be refused. */
const SANDBOXED = process.platform === "darwin";
/** The person, as git knows them: the test gives git no configuration, and the identity through the environment. */
const PERSON = { name: "Ada Person", email: "ada@person.invalid" };
const GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: PERSON.name, GIT_AUTHOR_EMAIL: PERSON.email, GIT_COMMITTER_NAME: PERSON.name, GIT_COMMITTER_EMAIL: PERSON.email };
const TRAILER = "Co-authored-by: LittleWhale <agent@littlewhale.invalid>";
const DESIGN = "Design: one module, greet.mjs, with greet(name), and its unit test beside it.";
const BOARD_MESSAGE = 'on the board "';

const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: { ...process.env, ...GIT }, stdio: "pipe" }).toString().trim();
const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));
const textOf = (message) => (typeof message?.content === "string" ? message.content : Array.isArray(message?.content) ? message.content.filter((part) => part?.type === "text").map((part) => part.text).join("\n") : "");
const lineOf = (text, label) => text.match(new RegExp(`^${label}: (.+)$`, "m"))?.[1]?.trim() ?? null;

/**
 * Every team, played: which agent asks is read from its system prompt, which call it is from the board's first
 * message, and how far it got from the assistant messages after that message. Each lead ends with ticket_finish
 * and a line; the Coder writes, commits, and answers.
 */
function play(request) {
  const system = systemText(request);
  const messages = request.body.messages ?? [];
  if (/You are the Coder\b/.test(system)) {
    const brief = textOf(messages.find((message) => message.role === "user"));
    const step = messages.filter((message) => message.role === "assistant").length;
    const author = lineOf(brief, "Author");
    const trailer = lineOf(brief, "Trailer");
    if (step === 0) return call("write", { file_path: "greet.mjs", content: 'export const greet = (name) => `Hello, ${name}.`;\n' });
    if (step === 1) return call("write", { file_path: "greet.test.mjs", content: 'import assert from "node:assert/strict";\nimport { test } from "node:test";\nimport { greet } from "./greet.mjs";\n\ntest("greet", () => assert.equal(greet("Ada"), "Hello, Ada."));\n' });
    if (step === 2) return call("bash", { description: "Commit the step", command: `git add greet.mjs greet.test.mjs && git commit -q --author="${author}" -m "Add a greet function" -m "${trailer}" && git log -1 --format=committed:%H` });
    return say("Result: done\nCommit: Add a greet function\nProblems: none");
  }
  const start = messages.findLastIndex((message) => message.role === "user" && textOf(message).includes(BOARD_MESSAGE));
  const first = start < 0 ? "" : textOf(messages[start]);
  const step = messages.slice(start + 1).filter((message) => message.role === "assistant").length;
  const finish = (verdict, note) => call("ticket_finish", { verdict, note });
  if (/You are the Viability Lead\b/.test(system) && first.includes("A ticket to take: T-1")) {
    if (step === 0) return call("ticket_note", { text: "Viability: approved\n1. Makes sense: yes, a greeting." });
    if (step === 1) return finish("advance", "Approved: small and worth it.");
    return say("Viability done.");
  }
  if (/You are the Architect\b/.test(system) && first.includes("A ticket to take: T-1")) {
    if (step === 0) return call("ticket_note", { text: DESIGN });
    if (step === 1) return call("ticket_create", { type: "development", title: "Add a greet function", description: "Do: add greet(name).\nWhere: greet.mjs\nKeep: nothing else changes.\nDone when: node --test passes." });
    if (step === 2) return finish("advance", "Designed: one task, T-2.");
    return say("Architect done.");
  }
  if (/You are the Architect\b/.test(system) && first.includes("A ticket you created came back resolved: T-2")) {
    if (step === 0) return finish("approve", "T-2 does what it asks.");
    return say("Approved.");
  }
  if (/You are the Developer\b/.test(system) && first.includes("A ticket to take: T-2")) {
    if (step === 0) {
      const brief = ["Goal: add greet(name), test first.", "Ticket: T-2 Add a greet function", `Folder: ${lineOf(first, "Folder")}`, "Files: greet.mjs, greet.test.mjs", "Test first: greet.test.mjs", "Keep: nothing else", "Done when: committed", `Author: ${lineOf(first, "Author")}`, `Trailer: ${lineOf(first, "Trailer")}`].join("\n");
      return call("subagent", { description: "Write greet", agent: CODER, prompt: brief });
    }
    if (step === 1) return finish("advance", "Committed greet.mjs and its test.");
    return say("Developer done.");
  }
  if (/You are the Peer Reviewer\b/.test(system) && first.includes("A ticket to take: T-3")) {
    if (step === 0) return finish("advance", "The change does what T-2 asks.");
    return say("Reviewed.");
  }
  return say(`Unscripted call: ${system.slice(0, 80)} / ${first.slice(0, 160)}`);
}

/** Start the server on `home` and `port`, git configured as the test says; resolves once it listens. */
async function startServer(home, port) {
  const child = spawn(process.execPath, [SERVER], { env: { ...process.env, ...GIT, PORT: String(port), HOST: "127.0.0.1", LITTLEWHALE_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("exit", () => reject(new Error(`The server did not start.\n${errors}`)));
  });
  const stop = async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    await exited;
  };
  return Object.assign(stop, { errors: () => errors });
}

test("a story goes from Backlog to Merged through every team of the Software development board, on the real server", { timeout: 600_000 }, async (t) => {
  const began = Date.now();
  const home = await mkdtemp(join(tmpdir(), "littlewhale-board-e2e-"));
  const directory = await realpath(await mkdtemp(join(tmpdir(), "littlewhale-board-dir-")));
  t.after(() => Promise.all([rm(home, { recursive: true, force: true, maxRetries: 5 }), rm(directory, { recursive: true, force: true, maxRetries: 5 })]));
  const model = await startScriptedModel({
    models: { team: { contextWindow: 131_072, maxOutput: 4096, script: [] } },
    routes: [
      { match: isTitle, respond: say("Board") },
      { match: (request) => lastUserText(request) === "Call the ping tool.", respond: say("pong") },
      { match: () => true, respond: play },
    ],
  });
  t.after(() => model.close());

  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const send = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  const api = async (method, path, body) => {
    const answer = await send(method, path, body);
    assert.ok(answer.status < 300, `${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
    return answer.body;
  };
  const stop = await startServer(home, port);
  t.after(() => stop());

  // The board as the person makes it: a copy of the predefined one, every team's workflow on the scripted model,
  // the empty directory, and Start.
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const board = await api("POST", "/api/boards", { copyOf: SOFTWARE, name: "Greeter" });
  const chosen = { providerId: provider.id, modelId: "team", name: "Team", vendor: "Other", providerName: "Scripted", effort: null };
  for (const workflowId of new Set(board.actors.filter((actor) => actor.kind === "team").map((actor) => actor.workflowId))) await api("PUT", `/api/workflows/${workflowId}/options`, { model: chosen });
  await api("PUT", `/api/boards/${board.id}/settings`, { source: { folder: directory } });
  const tickets = async () => (await api("GET", `/api/boards/${board.id}/tickets`));
  assert.equal((await tickets()).state.paused, true, "a new board does nothing until the person starts it");
  await api("POST", `/api/boards/${board.id}/resume`);
  await api("POST", `/api/boards/${board.id}/actions`, { action: "create", ticketType: "story", title: "Greet a person", description: "A person can be greeted by name." });

  /** Wait on the board's state, through its signature, until `check(view)` gives something; the server's errors explain a timeout. */
  let signature = "";
  let view = null;
  const until = async (check, what, ms = 300_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const answer = await api("GET", `/api/boards/${board.id}/tickets?signature=${encodeURIComponent(signature)}`);
      if (!answer.unchanged) view = answer;
      signature = answer.signature;
      if (view.pump?.problem || view.pump?.waiting) throw new Error(`The board stopped on ${JSON.stringify(view.pump)}.\n${stop.errors()}`);
      const value = await check(view);
      if (value) return value;
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(view.state.tickets.map((ticket) => [ticket.id, ticket.type, ticket.column, ticket.assignee]))} ${JSON.stringify(view.pump)}\n${stop.errors()}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  const ticketIn = (current, id) => current.state.tickets.find((ticket) => ticket.id === id);

  // The teams' part: the story resolves to the person once its one task is merged into its branch.
  await until((current) => ticketIn(current, "T-1")?.column === "resolved" && !current.pump?.running, "the story to come back resolved");
  const story = (await api("GET", `/api/boards/${board.id}/tickets/T-1`)).ticket;
  assert.equal(story.assignee, "human");
  await api("POST", `/api/boards/${board.id}/actions`, { action: "approve", ticket: "T-1", revision: story.revision });
  await until((current) => ticketIn(current, "T-1")?.column === "merged", "the story to be merged");
  await until(() => git(directory, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length === 1, "the tickets' worktrees to be closed");
  const took = Date.now() - began;

  // Every ticket is closed as the rules say: the story and its task merged, the review done.
  const final = (await tickets()).state;
  assert.deepEqual(final.tickets.map((ticket) => [ticket.id, ticket.type, ticket.column]), [["T-1", "story", "merged"], ["T-2", "development", "merged"], ["T-3", "review", "done"]]);
  assert.deepEqual(final.tickets.map((ticket) => ticket.attempts), [0, 0, 0], "no call ended without a verdict");
  assert.deepEqual(final.idle, {});

  // The directory: the rules as its first commit, and the Coder's file on its checked-out branch, by the person.
  const root = git(directory, "rev-list", "--max-parents=0", "HEAD");
  assert.equal(git(directory, "log", "-1", "--format=%s", root), "Add the project's working rules");
  assert.deepEqual(git(directory, "show", "--name-only", "--format=", root).split("\n").sort(), ["AGENTS.md", "DEVELOPMENT.md"]);
  assert.equal(git(directory, "symbolic-ref", "--short", "HEAD"), "main");
  assert.equal(git(directory, "status", "--porcelain"), "", "the merge leaves the person's working tree clean");
  // The Coder's commit went through its shell, in the ticket's worktree: on macOS under the OS sandbox, always;
  // elsewhere only when the host offers a sandbox, else its shell is refused and only the files' checks are skipped.
  const requests = model.requests.filter((request) => request.path?.endsWith("/chat/completions") && !isTitle(request));
  const coder = requests.filter((request) => /You are the Coder\b/.test(systemText(request)));
  const committed = coder.some((request) => toolResults(request).some((result) => /committed:[0-9a-f]{40}/.test(result.text)));
  if (SANDBOXED) assert.ok(committed, "the Coder's git commit went through under the sandbox");
  if (committed) {
    assert.match(await readFile(join(directory, "greet.mjs"), "utf8"), /export const greet/);
    assert.ok(existsSync(join(directory, "greet.test.mjs")));
    const [author, email, ...body] = git(directory, "log", "-1", "--format=%an%n%ae%n%B", "--", "greet.mjs").split("\n");
    assert.deepEqual([author, email], [PERSON.name, PERSON.email]);
    assert.equal(body.filter(Boolean).at(-1), TRAILER);
    assert.equal(git(directory, "log", "-1", "--format=%cn", "--", "greet.mjs"), "LittleWhale", "LittleWhale commits");
  } else t.diagnostic("The host refused the Coder's shell (no OS sandbox here): its file and commit were not checked.");

  // The calls, as the board recorded them on their tickets: who, how each started, in order.
  const calls = [];
  for (const ticket of final.tickets) for (const item of (await api("GET", `/api/boards/${board.id}/tickets/${ticket.id}`)).ticket.calls) calls.push({ ...item, ticket: ticket.id });
  const runs = [];
  for (const item of calls) runs.push({ ...item, run: await api("GET", `/api/runs/${item.run}`) });
  runs.sort((a, b) => a.run.startedAt.localeCompare(b.run.startedAt));
  t.diagnostic(`Calls: ${runs.map((item) => `${item.actor} ${item.start} ${item.ticket}`).join("; ")}. The flow took ${took} ms.`);
  assert.deepEqual(runs.map((item) => [item.actor, item.start, item.ticket]), [
    ["viability", "fresh", "T-1"],
    ["architect", "fresh", "T-1"],
    ["developer", "fresh", "T-2"],
    ["reviewer", "fresh", "T-3"],
    ["architect", "resumed", "T-2"],
  ]);
  for (const item of runs) assert.equal(item.run.status, "finished", `${item.actor}'s run on ${item.ticket} finished by itself`);
  // Never two runs of the board at once.
  for (let index = 1; index < runs.length; index += 1) assert.ok(runs[index - 1].run.endedAt <= runs[index].run.startedAt, `${runs[index - 1].actor}'s run ended before ${runs[index].actor}'s began`);

  // Each lead got the board's tools; the Coder, a helper, did not.
  const leads = requests.filter((request) => /You are the (Viability Lead|Architect|Developer|Peer Reviewer)\b/.test(systemText(request)));
  for (const request of leads) assert.ok(toolNames(request).includes("ticket_finish"), "a lead is offered ticket_finish");
  assert.ok(coder.length >= 4, "the Coder was called");
  for (const request of coder) assert.ok(!toolNames(request).includes("ticket_finish"), "a helper is not offered the board's tools");

  // The resumed Architect's first request carried the conversation it created the ticket in.
  const resumed = requests.find((request) => /You are the Architect\b/.test(systemText(request)) && lastUserText(request).includes("A ticket you created came back resolved: T-2"));
  assert.ok(resumed, "the Architect was called back on T-2");
  const carried = JSON.stringify(resumed.body.messages);
  assert.ok(carried.includes(DESIGN) && carried.includes("ticket_create"), "the resumed call carried its earlier conversation");

  // Nothing piles up: no environment of a run that ended remains.
  const environments = (await api("GET", "/api/environments")).environments;
  assert.deepEqual(environments.filter((item) => item.folder === directory || item.folder.startsWith(join(home, "boards"))), [], "the board's run environments are gone");
});
