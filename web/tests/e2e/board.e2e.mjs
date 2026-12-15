// A Kanban board worked from one story to Merged on the real server and engine, every team played by the engine's
// scripted model: a copy of the predefined Software development board works in an empty directory; the person starts
// it and puts one story in Backlog through the API, its description longer than a message the LittleWhale preset
// would save as a file. Viability first gives the verdict `reject`, which no tool takes any more, and is told in one
// sentence to ask the ticket's creator instead; it asks the person, and the ask's answer ends its use of tools: its
// next request is the final pass, where a read it still tries is refused by the engine and never reaches the board,
// and the request after it offers no tools, so it ends its turn with a line. The person answers and reopens the
// story, and Viability, resumed on the conversation it asked in, advances it. The Architect writes a design note, creates two
// development tickets, each a user story in its four parts, and advances; for each, in turn, the Developer has its Coder write a file and its test in the ticket's worktree
// and commit them there under the OS sandbox, the peer review the board makes by itself is approved, and the
// Architect, resumed on a branch of the context it created the tickets in, in the task's worktree, has its Project
// Reader read the file there and approves it; the board fast-forwards each into the story's branch, so the second is
// cut from a branch that has the first and needs no merge ticket; each Coder deletes a scratch file it made with a
// plain rm, whose approval the server allows at once, since nobody answers on a board; the person reopens the resolved story with a note,
// and it goes back to the Architect (not to viability), resumed on the context it designed the story in, told it came
// back, reopened by the person with a note, and given the note; the Architect finds nothing missing and advances it, so the story resolves again; the person
// approves it, and it lands on the directory's branch. The board commits nothing of its own, and no message becomes a
// file. The board works one team at a time (`concurrency` 1), so the order of the calls is the rules' alone.
// The scripted model answers by what each call's system prompt and first message say, so the test also shows that
// each team can tell which call it got. The test waits on the board's state alone: it reads the tickets route with
// the signature it last saw, every 100 ms, as the Web interface does (the route has no long poll); nothing waits on
// a fixed time for something to happen.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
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
const DESIGN = "Design: two modules, greet.mjs with greet(name) and farewell.mjs with farewell(name), each with its unit test beside it.";
const BOARD_MESSAGE = 'on the board "';
/** The Project Reader, the Architect's collaborator that reads the project. */
const READER = "1e0a0200-0000-4000-8000-000000000003";
/** The note the person reopens the resolved story with. */
const REOPEN = "Check that a farewell is said once only, then send it back to me.";
/** Each task's module: its ticket, its file, its function, and what it answers. */
const TASKS = { "T-2": { file: "greet", fn: "greet", says: "Hello" }, "T-3": { file: "farewell", fn: "farewell", says: "Goodbye" } };
/** The four parts of a ticket a team creates (`ticket_create`), for the story the tests build. */
const parts = (builds, accepted, more = {}) => ({ story: "As a person, I want to be greeted by name, so that I feel welcome.", builds, untouched: "Everything else.", accepted, ...more });
/** What the engine answers a tool call in the final pass (the step-limit feature's `FINAL_ANSWER_RETRY_NUDGE`). */
const NO_TOOLS = "Tools are no longer available. Write your answer now from the results above, in plain text.";
/** The person's answer to Viability's question. */
const ANSWER = "1. Yes: everyone is greeted, by the name they gave.";
/** What a tool answers a team that gives the verdict `reject`, which it may read in a prompt not yet changed. */
const NO_REJECT = 'verdict "reject" is not one of advance, return, approve, reopen, cancel; to ask the ticket\'s creator, call ticket_ask.';
/** The story's description: longer than the 4,000 characters over which the LittleWhale preset saves a message as a file. */
const DESCRIPTION = `A person can be greeted by name, and bid farewell. ${"Each word of this story matters to the team that reads it whole. ".repeat(80)}`;

/** The board's work folders, `<home>/boards/<board>/work`, once the board exists; read by `play` while the flow runs. */
let workRoot = null;
/** Each task's worktree as its creator's review found it, when that review began: whether it had an attachments folder. */
const atReview = {};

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
    const { file, fn, says } = TASKS[lineOf(brief, "Ticket")?.split(" ")[0]] ?? TASKS["T-2"];
    // A scratch file it made, then deleted with a plain rm: the shell asks for an approval, which the board answers.
    if (step === 0) return call("write", { file_path: `${file}.scratch.txt`, content: "notes\n" });
    if (step === 1) return call("bash", { description: "Delete the scratch file", command: `rm ${file}.scratch.txt` });
    if (step === 2) return call("write", { file_path: `${file}.mjs`, content: `export const ${fn} = (name) => \`${says}, \${name}.\`;\n` });
    if (step === 3) return call("write", { file_path: `${file}.test.mjs`, content: `import assert from "node:assert/strict";\nimport { test } from "node:test";\nimport { ${fn} } from "./${file}.mjs";\n\ntest("${fn}", () => assert.equal(${fn}("Ada"), "${says}, Ada."));\n` });
    if (step === 4) return call("bash", { description: "Commit the step", command: `git add ${file}.mjs ${file}.test.mjs && git commit -q --author="${author}" -m "Add a ${fn} function" -m "${trailer}" && git log -1 --format=committed:%H` });
    return say(`Result: done\nCommit: Add a ${fn} function\nProblems: none`);
  }
  if (/You are the Project Reader\b/.test(system)) {
    const brief = textOf(messages.find((message) => message.role === "user"));
    const step = messages.filter((message) => message.role === "assistant").length;
    if (step === 0) return call("read", { file_path: lineOf(brief, "Read") ?? "greet.mjs" });
    return say("Read it: it does what the ticket asks.");
  }
  const start = messages.findLastIndex((message) => message.role === "user" && textOf(message).includes(BOARD_MESSAGE));
  const first = start < 0 ? "" : textOf(messages[start]);
  const step = messages.slice(start + 1).filter((message) => message.role === "assistant").length;
  const finish = (verdict, note) => call("ticket_finish", { verdict, note });
  if (/You are the Viability Lead\b/.test(system) && first.includes("A ticket to take: T-1")) {
    if (step === 0) return call("ticket_note", { text: "Viability: approved\n1. Makes sense: yes, a greeting." });
    if (step === 1) return finish("reject", "Not sure.");
    if (step === 2) return call("ticket_ask", { questions: "1. Is every person greeted, or only some? I would greet everyone." });
    // A model that would wait inside its turn for the answer, by reading the board, for as long as it has tools.
    if (toolNames(request).length) return call("board_read", { ticket: "T-1" });
    return say("Asked the person.");
  }
  if (/You are the Viability Lead\b/.test(system) && first.includes("Your questions on T-1 were answered by the person")) {
    if (step === 0) return finish("advance", "Approved: small and worth it.");
    return say("Viability done.");
  }
  if (/You are the Architect\b/.test(system) && first.includes("T-1 came back to you, reopened by the person with a note")) {
    if (step === 0) return finish("advance", "Checked: farewell is said once; nothing is missing, so no new task.");
    return say("Architect done.");
  }
  if (/You are the Architect\b/.test(system) && first.includes("A ticket to take: T-1")) {
    if (step === 0) return call("ticket_note", { text: DESIGN });
    if (step === 1) return call("ticket_create", { type: "development", title: "Add a greet function", ...parts("A greeting by name.", "greet(name) answers Hello, name.") });
    if (step === 2) return call("ticket_create", { type: "development", title: "Add a farewell function", ...parts("A farewell by name.", "farewell(name) answers Goodbye, name.") });
    if (step === 3) return finish("advance", "Designed: two tasks, T-2 and T-3.");
    return say("Architect done.");
  }
  const resolved = first.match(/A ticket you created came back resolved: (T-\d+)/)?.[1];
  if (/You are the Architect\b/.test(system) && TASKS[resolved]) {
    // It reads the work where it is: with a read tool of its own if it has one, else through its Project Reader. The
    // Architect has no read tool today, so the Project Reader, a collaborator with a fresh session, reads; that its relative
    // path resolves to the task's file shows the call works in the task's worktree, though not the forked lead's own
    // tools directly.
    const path = `${TASKS[resolved].file}.mjs`;
    // The worktree as the developer, its Coder, and the peer reviewer left it: no message of theirs became a file.
    if (step === 0 && workRoot) atReview[resolved] = { attachments: existsSync(join(workRoot, resolved, "attachments")), worktree: existsSync(join(workRoot, resolved)) };
    if (step === 0) return toolNames(request).includes("read") ? call("read", { file_path: path }) : call("subagent", { description: "Read the work", agent: READER, prompt: `Read: ${path}\nSay what it exports.` });
    if (step === 1) return finish("approve", `${resolved} does what it asks.`);
    return say("Approved.");
  }
  const taken = first.match(/A ticket to take: (T-\d+)/)?.[1];
  if (/You are the Developer\b/.test(system) && TASKS[taken]) {
    const { file, fn } = TASKS[taken];
    if (step === 0) {
      const brief = [`Goal: add ${fn}(name), test first.`, `Ticket: ${taken} Add a ${fn} function`, `Folder: ${lineOf(first, "Folder")}`, `Files: ${file}.mjs, ${file}.test.mjs`, `Test first: ${file}.test.mjs`, "Keep: nothing else", "Done when: committed", `Author: ${lineOf(first, "Author")}`, `Trailer: ${lineOf(first, "Trailer")}`].join("\n");
      return call("subagent", { description: `Write ${fn}`, agent: CODER, prompt: brief });
    }
    if (step === 1) return finish("advance", `Committed ${file}.mjs and its test.`);
    return say("Developer done.");
  }
  if (/You are the Peer Reviewer\b/.test(system) && ["T-4", "T-5"].includes(taken)) {
    if (step === 0) return finish("advance", "The change does what its task asks.");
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
  await api("PUT", `/api/boards/${board.id}/settings`, { source: { folder: directory }, settings: { concurrency: 1 } });
  workRoot = join(home, "boards", board.id, "work");
  const tickets = async () => (await api("GET", `/api/boards/${board.id}/tickets`));
  assert.equal((await tickets()).state.paused, true, "a new board does nothing until the person starts it");
  await api("POST", `/api/boards/${board.id}/resume`);
  await api("POST", `/api/boards/${board.id}/actions`, { action: "create", ticketType: "story", title: "Greet a person", description: DESCRIPTION });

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

  // Viability asks the person; the person answers and reopens the story, which goes back to Viability.
  await until((current) => ticketIn(current, "T-1")?.column === "feedback" && !current.pump?.running?.length, "viability's questions to reach the person");
  const asked = (await api("GET", `/api/boards/${board.id}/tickets/T-1`)).ticket;
  assert.equal(asked.assignee, "human");
  await api("POST", `/api/boards/${board.id}/actions`, { action: "reopen", ticket: "T-1", revision: asked.revision, note: ANSWER });

  // The teams' part: the story resolves to the person once its one task is merged into its branch.
  await until((current) => ticketIn(current, "T-1")?.column === "resolved" && !current.pump?.running?.length, "the story to come back resolved");
  const resolvedOnce = (await api("GET", `/api/boards/${board.id}/tickets/T-1`)).ticket;
  assert.equal(resolvedOnce.assignee, "human");
  // The person sends it back with a note: it goes to Refinement, for the team that designed it, not to Backlog.
  await api("POST", `/api/boards/${board.id}/actions`, { action: "reopen", ticket: "T-1", revision: resolvedOnce.revision, note: REOPEN });
  assert.equal(ticketIn(await tickets(), "T-1").column, "refinement");
  await until((current) => ticketIn(current, "T-1")?.column === "resolved" && ticketIn(current, "T-1").arrival > resolvedOnce.arrival && !current.pump?.running?.length, "the reopened story to come back resolved");
  const story = (await api("GET", `/api/boards/${board.id}/tickets/T-1`)).ticket;
  assert.equal(story.assignee, "human");
  await api("POST", `/api/boards/${board.id}/actions`, { action: "approve", ticket: "T-1", revision: story.revision });
  await until((current) => ticketIn(current, "T-1")?.column === "merged", "the story to be merged");
  await until(() => git(directory, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length === 1, "the tickets' worktrees to be closed");
  const took = Date.now() - began;

  // Every ticket is closed as the rules say: the story and its tasks merged, the reviews done, and no merge ticket:
  // the second task was cut from the story's branch once the first was in it, so each merge was a fast-forward.
  const final = (await tickets()).state;
  assert.deepEqual(final.tickets.map((ticket) => [ticket.id, ticket.type, ticket.column]), [["T-1", "story", "merged"], ["T-2", "development", "merged"], ["T-3", "development", "merged"], ["T-4", "review", "done"], ["T-5", "review", "done"]]);
  assert.deepEqual(final.tickets.map((ticket) => ticket.attempts), [0, 0, 0, 0, 0], "no call ended without a verdict");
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
    assert.match(await readFile(join(directory, "farewell.mjs"), "utf8"), /export const farewell/);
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
  // What finishes work comes before what starts it: T-2's review, then its creator's review, before T-3 is taken.
  assert.deepEqual(runs.map((item) => [item.actor, item.start, item.ticket]), [
    ["viability", "fresh", "T-1"],
    ["viability", "resumed", "T-1"],
    ["architect", "fresh", "T-1"],
    ["developer", "fresh", "T-2"],
    ["reviewer", "fresh", "T-4"],
    ["architect", "resumed", "T-2"],
    ["developer", "fresh", "T-3"],
    ["reviewer", "fresh", "T-5"],
    ["architect", "resumed", "T-3"],
    ["architect", "resumed", "T-1"],
  ]);
  for (const item of runs) assert.equal(item.run.status, "finished", `${item.actor}'s run on ${item.ticket} finished by itself`);
  // Never two runs of the board at once.
  for (let index = 1; index < runs.length; index += 1) assert.ok(runs[index - 1].run.endedAt <= runs[index].run.startedAt, `${runs[index - 1].actor}'s run ended before ${runs[index].actor}'s began`);

  // Each lead got the board's tools; the Coder, a collaborator, did not.
  const leads = requests.filter((request) => /You are the (Viability Lead|Architect|Developer|Peer Reviewer)\b/.test(systemText(request)));
  // Each lead's first message is the board's, whole: never saved as a file and given in passages, though the story's
  // description alone is longer than the preset's limit for that.
  for (const request of leads) {
    const opening = textOf((request.body.messages ?? []).find((message) => message.role === "user"));
    assert.ok(opening.startsWith("You are "), `a lead's first message is the board's: ${opening.slice(0, 120)}`);
  }
  const viability = leads.find((request) => /You are the Viability Lead\b/.test(systemText(request)));
  // A team whose prompt still says `reject` is answered in one sentence that names ticket_ask, and goes on.
  const told = leads.filter((request) => /You are the Viability Lead\b/.test(systemText(request))).flatMap((request) => toolResults(request)).map((result) => result.text);
  assert.ok(told.some((text) => text.includes(NO_REJECT)), JSON.stringify(told));
  // The ask's answer ended the team's use of tools: its next request was the final pass (tool_choice none), the read
  // it still tried there was refused by the engine and never reached the board, and the request after offered no
  // tools; the call ended with the team's line.
  const askedCall = runs.find((item) => item.actor === "viability" && item.start === "fresh");
  const waited = leads.filter((request) => /You are the Viability Lead\b/.test(systemText(request)) && !JSON.stringify(request.body.messages).includes("were answered by the person"));
  const askedAt = waited.findIndex((request) => toolResults(request).some((result) => result.text.startsWith("Your questions are on T-1")));
  assert.ok(askedAt > 0, "viability asked");
  const after = waited.slice(askedAt);
  assert.deepEqual(after.map((request) => [request.body.tool_choice ?? null, toolNames(request).length > 0]), [["none", true], [null, false]]);
  assert.equal(toolResults(after[0]).at(-1).text, "Your questions are on T-1, sent to the person. When they answer, T-1 comes back to you in this conversation, in a later call, not in this turn. End your turn now with one line.");
  assert.ok(toolResults(after[1]).at(-1).text.startsWith(`Error: ${NO_TOOLS}`), toolResults(after[1]).at(-1).text);
  assert.ok(!after.flatMap((request) => toolResults(request)).some((result) => /Columns:|Column: |is over: it is in/.test(result.text)), "no read reached the board");
  assert.equal(askedCall.run.status, "finished");
  // The person's answer reached Viability, resumed on the conversation it asked in.
  const answered = leads.find((request) => /You are the Viability Lead\b/.test(systemText(request)) && JSON.stringify(request.body.messages).includes("were answered by the person"));
  assert.ok(answered && JSON.stringify(answered.body.messages).includes(ANSWER) && JSON.stringify(answered.body.messages).includes("Is every person greeted"), "viability was resumed with the answer, on the conversation it asked in");
  assert.ok(textOf((viability.body.messages ?? []).find((message) => message.role === "user")).includes(DESCRIPTION.trim()), "the story's description reached viability whole");
  for (const request of requests) assert.ok(!JSON.stringify(request.body.messages).includes("<pasted_text"), "no message became a file");
  // Every lead request offers the board's tools, but the one after a final pass, which offers none.
  for (const request of leads.filter((item) => toolNames(item).length)) assert.ok(toolNames(request).includes("ticket_finish"), "a lead is offered ticket_finish");
  assert.equal(leads.filter((item) => !toolNames(item).length).length, 1, "only the call that asked lost its tools");
  assert.ok(coder.length >= 6, "the Coder was called");
  // Each Coder's plain rm asked for an approval, which the server allowed at once: the file it made in its own work
  // folder was deleted, and its call went on to its verdict (no attempt was counted, above).
  if (committed) {
    const developers = runs.filter((item) => item.actor === "developer");
    for (const item of developers) {
      const asked = (item.run.interactions ?? []).filter((interaction) => interaction.kind === "approval");
      assert.deepEqual(asked.map((interaction) => [interaction.tool, interaction.outcome]), [["bash", "allowed"]], `${item.ticket}'s approvals: ${JSON.stringify(item.run.interactions)}`);
    }
    const results = coder.flatMap((request) => toolResults(request)).map((result) => result.text);
    assert.ok(!results.some((text) => /rejected permission|Nobody answers|Blocked command/.test(text)), `no Coder call was refused: ${JSON.stringify(results.map((text) => text.slice(0, 120)))}`);
    assert.ok(!git(directory, "log", "--all", "--name-only", "--format=").split("\n").some((path) => path.endsWith(".scratch.txt")), "no scratch file was committed");
  }
  for (const request of coder) assert.ok(!toolNames(request).includes("ticket_finish"), "a collaborator is not offered the board's tools");

  // The reopened story reached the Architect with the person's note, told it came back, on the context it designed it in.
  const reopenedText = (request) => (request.body.messages ?? []).filter((message) => message.role === "user").map(textOf).find((text) => text.includes("T-1 came back to you, reopened by the person with a note: it is not new.")) ?? null;
  const reopened = requests.find((request) => /You are the Architect\b/.test(systemText(request)) && reopenedText(request));
  assert.ok(reopened, "the Architect was called on the reopened story");
  assert.ok(reopenedText(reopened).includes(REOPEN), "with the person's note");
  assert.ok(!requests.some((request) => /You are the Viability Lead\b/.test(systemText(request)) && JSON.stringify(request.body.messages).includes(REOPEN)), "viability was not called again");
  assert.ok(JSON.stringify(reopened.body.messages).includes(DESIGN), "resumed on the conversation it designed the story in");

  // The resumed Architect's first request carried the conversation it created the ticket in.
  // Its new folder is said after the board's message, as the engine says a session's new working directory.
  const resumed = requests.find((request) => /You are the Architect\b/.test(systemText(request)) && (request.body.messages ?? []).some((message) => message.role === "user" && /came back resolved: T-2\b/.test(textOf(message))));
  assert.ok(resumed, "the Architect was called back on T-2");
  assert.ok(lastUserText(resumed).includes(join(home, "boards", board.id, "work", "T-2")), "in the task's worktree");
  const carried = JSON.stringify(resumed.body.messages);
  assert.ok(carried.includes(DESIGN) && carried.includes("ticket_create"), "the resumed call carried its earlier conversation");

  // The creator's review worked where the work is: resumed on a branch of a session saved in the directory, it read
  // each task's file in the task's worktree, and was not refused.
  const reads = requests.filter((request) => /You are the (Architect|Project Reader)\b/.test(systemText(request)) && toolResults(request).length);
  for (const { fn } of Object.values(TASKS)) {
    const read = reads.flatMap((request) => toolResults(request)).find((result) => result.text.includes(`export const ${fn}`));
    assert.ok(read, `the creator's review read ${fn}'s file in the task's worktree: ${JSON.stringify(reads.flatMap((request) => toolResults(request)).map((result) => result.text.slice(0, 200)))}`);
  }

  // The board committed nothing of its own: every commit is the rules', or a Coder's, and no message file was left
  // in the directory, in a work folder, or in the repository's history.
  const subjects = git(directory, "log", "--all", "--format=%s").split("\n");
  assert.ok(!subjects.some((subject) => /uncommitted/i.test(subject)), subjects.join(" | "));
  assert.ok(!git(directory, "log", "--all", "--name-only", "--format=").split("\n").some((path) => path.startsWith("attachments/")));
  assert.equal(existsSync(join(directory, "attachments")), false);
  const work = join(home, "boards", board.id, "work");
  for (const folder of existsSync(work) ? await readdir(work) : []) assert.equal(existsSync(join(work, folder, "attachments")), false, `${folder} has an attachments folder`);
  // The work folders are closed by now, so they were looked at while they were open: when each creator's review began.
  assert.deepEqual(atReview, { "T-2": { attachments: false, worktree: true }, "T-3": { attachments: false, worktree: true } });

  // Nothing piles up: no environment of a run that ended remains.
  const environments = (await api("GET", "/api/environments")).environments;
  assert.deepEqual(environments.filter((item) => item.folder === directory || item.folder.startsWith(join(home, "boards"))), [], "the board's run environments are gone");
});

// QA checks a ticket, finds a fault, and files an issue as a person would: the issue, then its note, then its verdict.
// Filing does not end its work; its advance sends its ticket back to wait for the issue. The Developer fixes the
// issue, the peer review approves it, QA approves it as its creator, and the board merges it into the story's branch.
// QA's ticket comes back to QA, resumed on the conversation it handed the ticket over in and told that what it waited
// for is in, and its work folder, cut from the story's branch before the fix, is brought up to date first: the file
// its Test Writer reads there has the fix, so QA advances instead of filing the same issue.

/** The Test Writer, the QA Lead's collaborator. */
const TEST_WRITER = "1e0a0200-0000-4000-8000-000000000014";
/** What the greeting says before the fix, and after. */
const WRONG = "Helo";
const RIGHT = "Hello";
/** The scripted teams of the QA story, and what they saw, for the test to read: the Test Writer's reads, in order. */
const qaSeen = { reads: [], workRoot: null };

function playQa(request) {
  const system = systemText(request);
  const messages = request.body.messages ?? [];
  const step = (from = 0) => messages.slice(from).filter((message) => message.role === "assistant").length;
  if (/You are the Coder\b/.test(system)) {
    const brief = textOf(messages.find((message) => message.role === "user"));
    const word = lineOf(brief, "Word");
    // Written by the shell, which may replace a file it did not read first, then committed.
    const file = `cat > greet.mjs <<'EOF'\nexport const greet = (name) => \`${word}, \${name}.\`;\nEOF`;
    if (step() === 0) return call("bash", { description: "Write and commit the step", command: `${file}\ngit add greet.mjs && git commit -q --author="${lineOf(brief, "Author")}" -m "Greet a person" -m "${lineOf(brief, "Trailer")}" && git log -1 --format=committed:%H` });
    return say("Result: done\nCommit: Greet a person\nProblems: none");
  }
  if (/You are the Test Writer\b/.test(system)) {
    if (step() === 0) return call("read", { file_path: "greet.mjs" });
    const read = toolResults(request).at(-1)?.text ?? "";
    qaSeen.reads.push(read);
    return say(`Checked: ${read.includes(RIGHT) ? "says Hello" : "says Helo"}`);
  }
  const start = messages.findLastIndex((message) => message.role === "user" && textOf(message).includes(BOARD_MESSAGE));
  const first = start < 0 ? "" : textOf(messages[start]);
  const at = step(start + 1);
  const results = messages.slice(start + 1).filter((message) => message.role === "tool").map(textOf);
  const finish = (verdict, note) => call("ticket_finish", { verdict, note });
  const taken = first.match(/A ticket to take: (T-\d+)/)?.[1];
  const resolved = first.match(/(?:A ticket you created|An issue you filed) came back resolved: (T-\d+)/)?.[1];
  if (/You are the Viability Lead\b/.test(system) && taken === "T-1") return at === 0 ? finish("advance", "Worth it.") : say("Done.");
  if (/You are the Architect\b/.test(system) && taken === "T-1") {
    if (at === 0) return call("ticket_create", { type: "development", title: "Add a greet function", ...parts("A greeting by name.", "greet(name) answers Hello, name.") });
    if (at === 1) return call("ticket_create", { type: "qa", title: "Check the greeting", ...parts("The greeting.", "A person greeted by name reads Hello, name."), dependsOn: ["T-2"] });
    if (at === 2) return finish("advance", "Designed: T-2 and its check T-3.");
    return say("Done.");
  }
  if (/You are the Architect\b/.test(system) && resolved) return at === 0 ? finish("approve", `${resolved} is right.`) : say("Approved.");
  if (/You are the Developer\b/.test(system) && taken) {
    if (at === 0) return call("subagent", { description: "Write greet", agent: CODER, prompt: [`Ticket: ${taken}`, `Word: ${taken === "T-2" ? WRONG : RIGHT}`, `Author: ${lineOf(first, "Author")}`, `Trailer: ${lineOf(first, "Trailer")}`].join("\n") });
    if (at === 1) return finish("advance", "Committed greet.mjs.");
    return say("Done.");
  }
  if (/You are the Peer Reviewer\b/.test(system) && taken) return at === 0 ? finish("advance", "Right.") : say("Reviewed.");
  if (/You are the QA Lead\b/.test(system) && resolved) return at === 0 ? finish("approve", `${resolved} is fixed.`) : say("Approved.");
  if (/You are the QA Lead\b/.test(system) && (taken === "T-3" || first.includes("What T-3 waited for is in its branch now"))) {
    if (at === 0) return call("subagent", { description: "Check the greeting", agent: TEST_WRITER, prompt: "Goal: read greet.mjs and say what the greeting says." });
    const fine = results.some((text) => text.includes("says Hello"));
    if (fine) return at === 1 ? finish("advance", "The greeting says Hello.") : say("QA done.");
    // The fault: the issue first, with the path as the Test Writer's folder gives it; then the note, then the verdict.
    if (at === 1) return call("ticket_create", { type: "issue", title: "The greeting says Helo", ...parts("The greeting's word.", "A person greeted by name reads Hello, name.", { evidence: `${join(qaSeen.workRoot ?? "", "T-3", "greet.mjs")} says Helo.` }) });
    if (at === 2) return call("ticket_note", { text: "Checked the greeting: it says Helo. Filed the fault as an issue." });
    if (at === 3) return finish("advance", "One fault, filed.");
    return say("QA done.");
  }
  return say(`Unscripted call: ${system.slice(0, 80)} / ${first.slice(0, 160)}`);
}

test("QA files an issue and finishes its ticket; when the fix is merged, its ticket comes back to it in a folder that has the fix", { timeout: 600_000, skip: !SANDBOXED && "the Coder commits only under the OS sandbox, tested on macOS" }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-board-qa-e2e-"));
  const directory = await realpath(await mkdtemp(join(tmpdir(), "littlewhale-board-qa-dir-")));
  t.after(() => Promise.all([rm(home, { recursive: true, force: true, maxRetries: 5 }), rm(directory, { recursive: true, force: true, maxRetries: 5 })]));
  const model = await startScriptedModel({
    models: { team: { contextWindow: 131_072, maxOutput: 4096, script: [] } },
    routes: [
      { match: isTitle, respond: say("Board") },
      { match: (request) => lastUserText(request) === "Call the ping tool.", respond: say("pong") },
      { match: () => true, respond: playQa },
    ],
  });
  t.after(() => model.close());
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const api = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const answer = await response.json();
    assert.ok(response.status < 300, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  const stop = await startServer(home, port);
  t.after(() => stop());
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const board = await api("POST", "/api/boards", { copyOf: SOFTWARE, name: "Greeter QA" });
  const chosen = { providerId: provider.id, modelId: "team", name: "Team", vendor: "Other", providerName: "Scripted", effort: null };
  for (const workflowId of new Set(board.actors.filter((actor) => actor.kind === "team").map((actor) => actor.workflowId))) await api("PUT", `/api/workflows/${workflowId}/options`, { model: chosen });
  await api("PUT", `/api/boards/${board.id}/settings`, { source: { folder: directory }, settings: { concurrency: 1 } });
  qaSeen.workRoot = join(home, "boards", board.id, "work");
  await api("POST", `/api/boards/${board.id}/resume`);
  await api("POST", `/api/boards/${board.id}/actions`, { action: "create", ticketType: "story", title: "Greet a person", description: "A person is greeted by name." });
  const until = async (check, what, ms = 300_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const view = await api("GET", `/api/boards/${board.id}/tickets`);
      if (view.pump?.problem || view.pump?.waiting) throw new Error(`The board stopped on ${JSON.stringify(view.pump)}.\n${stop.errors()}`);
      if (check(view)) return view;
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(view.state.tickets.map((ticket) => [ticket.id, ticket.type, ticket.column, ticket.assignee]))} ${JSON.stringify(view.pump)}\n${stop.errors()}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  const ticketIn = (view, id) => view.state.tickets.find((ticket) => ticket.id === id);
  await until((view) => ticketIn(view, "T-1")?.column === "resolved" && !view.pump?.running?.length, "the story to come back resolved");
  const story = (await api("GET", `/api/boards/${board.id}/tickets/T-1`)).ticket;
  await api("POST", `/api/boards/${board.id}/actions`, { action: "approve", ticket: "T-1", revision: story.revision });
  const final = (await until((view) => ticketIn(view, "T-1")?.column === "merged", "the story to be merged")).state;

  // One issue, fixed once: no second issue was filed for the same fault.
  assert.deepEqual(final.tickets.map((ticket) => [ticket.id, ticket.type, ticket.column]), [
    ["T-1", "story", "merged"], ["T-2", "development", "merged"], ["T-3", "qa", "merged"], ["T-4", "review", "done"], ["T-5", "issue", "merged"], ["T-6", "review", "done"],
  ]);
  assert.deepEqual(final.tickets.map((ticket) => ticket.attempts), [0, 0, 0, 0, 0, 0], "no call ended without a verdict");
  assert.equal(await readFile(join(directory, "greet.mjs"), "utf8"), "export const greet = (name) => `Hello, ${name}.`;\n");
  // The Test Writer read the fault first, then, in the same QA ticket's folder brought up to date, the fix.
  assert.equal(qaSeen.reads.length, 2, JSON.stringify(qaSeen.reads));
  assert.match(qaSeen.reads[0], /Helo,/);
  assert.match(qaSeen.reads[1], /Hello,/);

  // What QA wrote is on its ticket, and the issue's path is the project's: no work folder is named on the board.
  const qa = (await api("GET", `/api/boards/${board.id}/tickets/T-3`)).ticket;
  assert.ok(qa.notes.some((note) => note.actor === "qa" && note.text === "Checked the greeting: it says Helo. Filed the fault as an issue."), JSON.stringify(qa.notes));
  assert.ok(qa.notes.some((note) => note.kind === "system" && note.waits?.join() === "T-5"));
  const issue = (await api("GET", `/api/boards/${board.id}/tickets/T-5`)).ticket;
  assert.equal(lineOf(issue.description, "Evidence"), "greet.mjs says Helo.", issue.description);
  // A ticket that checks work carries the story and what is validated, and no steps; one that fixes does not.
  assert.match(qa.description, /\nWhat is validated is that the functionality works as a person uses it, not only that its parts are there\.$/);
  assert.doesNotMatch(issue.description, /What is validated/);

  // QA's calls: the first filed, noted, and advanced, each answered as its work went on; the second was told why it came back.
  const requests = model.requests.filter((request) => request.path?.endsWith("/chat/completions") && !isTitle(request));
  const leads = requests.filter((request) => /You are the QA Lead\b/.test(systemText(request)));
  const results = leads.flatMap((request) => toolResults(request)).map((result) => result.text);
  assert.ok(results.some((text) => text.startsWith("Created T-5. Your ticket T-3 now waits for it and stays yours: file any other fault as its own issue, then advance T-3 with your note;")), JSON.stringify(results));
  assert.ok(results.includes("Note added to T-3."));
  assert.ok(results.some((text) => text.startsWith("T-3 is now in To do: it waits for T-5, which is not in the branch yet.")));
  // Each request's own board message: a resumed call's is the last, after the conversation it carries.
  const opening = (request) => textOf((request.body.messages ?? []).findLast((message) => message.role === "user" && textOf(message).includes(BOARD_MESSAGE)));
  const openings = leads.map(opening);
  const back = leads.find((request) => opening(request).includes("What T-3 waited for is in its branch now: T-5."));
  assert.ok(back, JSON.stringify(openings.map((text) => text.split("\n")[1])));
  const again = opening(back);
  assert.ok(again.includes("\nThis is the conversation you had when you last handed it over."), again);
  assert.match(again, /\nYour work folder now has everything merged into kanban\/T-1-[a-z0-9-]+ so far\.\n/);
  assert.ok(!again.includes("An earlier call"));
  // Called back on the context it handed T-3 over with: its first call, the fault it found and filed, is in it.
  const carried = JSON.stringify(back.body.messages);
  assert.ok(carried.includes("Checked the greeting: it says Helo. Filed the fault as an issue.") && carried.includes("Created T-5."), "the QA Lead's first call is in its conversation");
  assert.deepEqual(qa.calls.filter((item) => item.actor === "qa").map((item) => item.start), ["fresh", "resumed"]);
});

// Two teams at work at once (`concurrency` 2): the same story as the first test, the person answering Viability's
// question and approving the story as soon as it resolves. While the peer review of the first task runs, the Developer takes the second: two calls overlap, and
// no two calls at once share a team or a ticket. The second task, cut from the story's branch before the first was in
// it, is brought up to date in its worktree when its creator reviews it, so it too lands by a fast-forward.
test("a board with two teams at work at once runs two calls together, never two of one team or one ticket", { timeout: 600_000, skip: !SANDBOXED && "the Coder commits only under the OS sandbox, tested on macOS" }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-board-two-e2e-"));
  const directory = await realpath(await mkdtemp(join(tmpdir(), "littlewhale-board-two-dir-")));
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
  const api = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const answer = await response.json();
    assert.ok(response.status < 300, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  const stop = await startServer(home, port);
  t.after(() => stop());
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const board = await api("POST", "/api/boards", { copyOf: SOFTWARE, name: "Greeter at two" });
  const chosen = { providerId: provider.id, modelId: "team", name: "Team", vendor: "Other", providerName: "Scripted", effort: null };
  for (const workflowId of new Set(board.actors.filter((actor) => actor.kind === "team").map((actor) => actor.workflowId))) await api("PUT", `/api/workflows/${workflowId}/options`, { model: chosen });
  await api("PUT", `/api/boards/${board.id}/settings`, { source: { folder: directory }, settings: { concurrency: 2 } });
  workRoot = join(home, "boards", board.id, "work");
  await api("POST", `/api/boards/${board.id}/resume`);
  await api("POST", `/api/boards/${board.id}/actions`, { action: "create", ticketType: "story", title: "Greet a person", description: DESCRIPTION });
  const ticketIn = (view, id) => view.state.tickets.find((ticket) => ticket.id === id);
  // Every look at the board: never more calls at once than the setting, and never two of one team or one ticket.
  let most = 0;
  const until = async (check, what, ms = 300_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const view = await api("GET", `/api/boards/${board.id}/tickets`);
      if (view.pump?.problem || view.pump?.waiting) throw new Error(`The board stopped on ${JSON.stringify(view.pump)}.\n${stop.errors()}`);
      const running = view.pump?.running ?? [];
      most = Math.max(most, running.length);
      assert.ok(running.length <= 2, JSON.stringify(running));
      assert.equal(new Set(running.map((call) => call.actor)).size, running.length, JSON.stringify(running));
      assert.equal(new Set(running.map((call) => call.ticket)).size, running.length, JSON.stringify(running));
      if (check(view)) return view;
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(view.state.tickets.map((ticket) => [ticket.id, ticket.type, ticket.column, ticket.assignee]))} ${JSON.stringify(view.pump)}\n${stop.errors()}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  await until((view) => ticketIn(view, "T-1")?.column === "feedback" && !view.pump?.running?.length, "viability's questions to reach the person");
  const asked = (await api("GET", `/api/boards/${board.id}/tickets/T-1`)).ticket;
  await api("POST", `/api/boards/${board.id}/actions`, { action: "reopen", ticket: "T-1", revision: asked.revision, note: ANSWER });
  await until((view) => ticketIn(view, "T-1")?.column === "resolved" && !view.pump?.running?.length, "the story to come back resolved");
  const story = (await api("GET", `/api/boards/${board.id}/tickets/T-1`)).ticket;
  await api("POST", `/api/boards/${board.id}/actions`, { action: "approve", ticket: "T-1", revision: story.revision });
  const final = (await until((view) => ticketIn(view, "T-1")?.column === "merged", "the story to be merged")).state;
  assert.deepEqual(final.tickets.map((ticket) => [ticket.id, ticket.type, ticket.column]), [["T-1", "story", "merged"], ["T-2", "development", "merged"], ["T-3", "development", "merged"], ["T-4", "review", "done"], ["T-5", "review", "done"]]);
  assert.deepEqual(final.tickets.map((ticket) => ticket.attempts), [0, 0, 0, 0, 0], "no call ended without a verdict");
  assert.match(await readFile(join(directory, "greet.mjs"), "utf8"), /export const greet/);
  assert.match(await readFile(join(directory, "farewell.mjs"), "utf8"), /export const farewell/);

  // The calls as their runs record them: two overlapped, and no overlapping pair shared a team or a ticket.
  const calls = [];
  for (const ticket of final.tickets) for (const item of (await api("GET", `/api/boards/${board.id}/tickets/${ticket.id}`)).ticket.calls) calls.push({ ...item, ticket: ticket.id, run: await api("GET", `/api/runs/${item.run}`) });
  const overlapping = [];
  for (const [index, a] of calls.entries()) for (const b of calls.slice(index + 1)) if (a.run.startedAt < b.run.endedAt && b.run.startedAt < a.run.endedAt) overlapping.push([a, b]);
  t.diagnostic(`At once: ${overlapping.map(([a, b]) => `${a.actor} on ${a.ticket} with ${b.actor} on ${b.ticket}`).join("; ")}; the most seen running: ${most}.`);
  assert.ok(overlapping.length > 0, "two calls ran at once");
  for (const [a, b] of overlapping) {
    assert.notEqual(a.actor, b.actor, `${a.actor} ran twice at once`);
    assert.notEqual(a.ticket, b.ticket, `${a.ticket} had two calls at once`);
  }
});
