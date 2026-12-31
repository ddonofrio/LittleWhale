// A stand-in for LittleWhale's web server that the launcher's tests start in its place, with the few routes the
// launcher uses. `plan.json` beside it says what each message to a run does, one word a run: `answer` asks the model
// once, writes a file and answers; `ask` only asks the model; `crash` ends the server; `fail` answers with an error.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PLAN = fileURLToPath(new URL("plan.json", import.meta.url));
const home = process.env.LITTLEWHALE_HOME;
const project = join(home, "environments", "project");
const workflow = { id: "1e0a0140-0000-4000-8000-000000000001", name: "Mini Coder", startId: "user", nodes: [{ id: "user", kind: "user" }, { id: "coder", kind: "harness", harnessId: "h" }], edges: [] };
let provider;
let run;

async function models() {
  const { data } = await (await fetch(`${provider.baseURL}/models`)).json();
  return { vendors: [{ vendor: "Other", models: data.map((model) => ({ name: model.id, contextWindow: model.context_length, input: model.input_modalities ?? null, providers: [{ id: provider.id, name: provider.name, modelId: model.id }] })) }] };
}

async function work() {
  const [act, ...rest] = JSON.parse(readFileSync(PLAN, "utf8"));
  writeFileSync(PLAN, JSON.stringify(rest));
  if (act === "crash") process.exit(3);
  if (act !== "fail") {
    const reply = await fetch(`${provider.baseURL}/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: run.model.modelId, stream: true, messages: [{ role: "user", content: run.messages[0].text }] }) });
    await reply.text();
  }
  if (act === "ask") return;
  if (act === "answer") writeFileSync(join(project, "pong.html"), "Pong");
  run.messages.push({ from: "coder", text: act, ...(act === "fail" ? { error: true } : {}) });
  run.turn = "user";
}

const routes = {
  "POST /api/providers": (body) => (provider = { id: "p", ...body }),
  "GET /api/models": models,
  "GET /api/workflows": () => ({ workflows: [workflow] }),
  "GET /api/harnesses": () => ({ harnesses: [{ id: "h", builtin: true, name: "Mini Coder", swarmIds: ["s"], options: {}, agentOptions: { a: { x: 1 } } }] }),
  "GET /api/swarms": () => ({ swarms: [{ id: "s", agents: [{ agentId: "a" }, { agentId: "b" }] }] }),
  "POST /api/harnesses": (body) => ({ id: "h2", ...body }),
  "POST /api/workflows": (body) => ({ id: "w2", ...body }),
  "GET /api/environments": () => ({ environments: [{ id: "e", folder: project }] }),
  "POST /api/runs": (body) => (run = { id: "r", environmentId: "e", status: "running", turn: "user", messages: [], workflow, model: body.model }),
  "GET /api/runs": () => ({ runs: [run] }),
  "GET /api/runs/r/interactions": () => ({ interactions: [] }),
  "POST /api/runs/r/stop": () => ((run.status = "stopped"), run),
  "POST /api/runs/r/messages": (body) => {
    mkdirSync(project, { recursive: true });
    Object.assign(run, { turn: null, messages: [{ from: "user", text: body.text }] });
    setTimeout(work, 50);
    return run;
  },
};

const server = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
  const answer = await routes[`${request.method} ${request.url}`]?.(body);
  response.writeHead(answer ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(answer ?? { error: "Not found" }));
});
server.listen(0, "127.0.0.1", () => console.log(`LittleWhale Web: http://127.0.0.1:${server.address().port}`));
