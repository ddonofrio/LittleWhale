// LittleWhale as the launcher drives it: its web server as a program of its own on a throwaway home, and the calls of
// its HTTP API that set Mini Coder up, start it, and follow it. Nothing of LittleWhale's code is imported.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startProgram } from "./processes.mjs";

/** The predefined workflow Mini Coder (workflows/littlewhale/mini-coder/). */
export const MINI_CODER = "1e0a0140-0000-4000-8000-000000000001";
const THOUGHT = "thoughtOpenedByTemplate";
const STRICT = "strict-tools";

export class LittleWhale {
  #program;
  #sleep;

  /** Starts the web server of the LittleWhale at `root` on `home`, on a port the system chooses. */
  static async start({ root, home, log, sleep }) {
    const own = new LittleWhale();
    own.#sleep = sleep;
    own.#program = await startProgram(process.execPath, [join(root, "web", "server.mjs")], {
      cwd: root, env: { LITTLEWHALE_HOME: home, HOST: "127.0.0.1", PORT: "0" }, log,
    });
    const end = Date.now() + 120_000;
    try {
      while (!own.url) {
        const said = existsSync(log) ? readFileSync(log, "utf8") : "";
        own.url = /^LittleWhale Web: (http\S+)$/m.exec(said)?.[1];
        if (own.url) break;
        if (!own.running || Date.now() > end) throw new Error(`LittleWhale's server did not start. What it said is in ${log}`);
        await sleep(100);
      }
    } catch (failure) {
      await own.stop();
      throw failure;
    }
    return own;
  }

  get running() {
    return this.#program.running;
  }

  /** The server closes its harnesses and gives up on them after 8 seconds. */
  stop() {
    return this.#program.stop(20_000);
  }

  async api(method, path, body) {
    const reply = await fetch(this.url + path, {
      method, headers: body ? { "content-type": "application/json" } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(120_000),
    });
    const answer = await reply.json();
    if (!reply.ok) throw new Error(`LittleWhale answered ${reply.status} to ${method} ${path}: ${answer.error ?? JSON.stringify(answer)}`);
    return answer;
  }

  /**
   * Sets up the provider at `baseURL` and Mini Coder on `modelId`. Checks that LittleWhale knows the model's context
   * and takes it to read text only, since both come from the model list and fail silently. With `thought` "template"
   * the workflow runs on a copy of its harness whose agents know that the chat template opens the thought; with
   * `strictTools` on a copy whose option of that name has the value given.
   * @returns {Promise<{workflowId: string, model: object, about: object}>}
   */
  async setUp({ baseURL, modelId, context, thought, strictTools }) {
    const provider = await this.api("POST", "/api/providers", { kind: "custom", name: "LWIE", baseURL, api: "openai" });
    const { vendors } = await this.api("GET", "/api/models");
    const [found] = vendors.flatMap(({ vendor, models }) =>
      models.flatMap((model) => model.providers.filter((item) => item.id === provider.id && item.modelId === modelId).map((item) => ({ vendor, model, item }))));
    if (!found) throw new Error(`LittleWhale does not list ${modelId} from ${baseURL}`);
    const { contextWindow, input } = found.model;
    if (contextWindow !== context) throw new Error(`LittleWhale takes the context to be ${contextWindow}, and LWIE says ${context}`);
    if (!Array.isArray(input) || input.includes("image")) throw new Error(`LittleWhale takes ${modelId} to see pictures (input ${JSON.stringify(input)}), which LWIE refuses`);
    const model = { providerId: provider.id, modelId, name: found.model.name, vendor: found.vendor, providerName: found.item.name, effort: null };
    const { workflowId, harnessId } = await this.#workflow({ thought, strictTools });
    return { workflowId, model, about: { workflow_id: workflowId, harness_id: harnessId, context_window: contextWindow, input, effort: found.item.effort ?? null } };
  }

  async #workflow({ thought, strictTools }) {
    const { workflows } = await this.api("GET", "/api/workflows");
    const { name, startId, nodes, edges } = workflows.find(({ id }) => id === MINI_CODER);
    const own = nodes.find(({ kind }) => kind === "harness").harnessId;
    if (thought !== "template" && !strictTools) return { workflowId: MINI_CODER, harnessId: own };
    const [{ harnesses }, { swarms }] = [await this.api("GET", "/api/harnesses"), await this.api("GET", "/api/swarms")];
    const { id, builtin, ...harness } = harnesses.find((item) => item.id === own);
    const agents = swarms.filter((swarm) => harness.swarmIds.includes(swarm.id)).flatMap((swarm) => swarm.agents.map(({ agentId }) => agentId));
    const options = strictTools ? { ...harness.options, [STRICT]: { ...harness.options[STRICT], strictTools } } : harness.options;
    const agentOptions = { ...harness.agentOptions };
    if (thought === "template") for (const agent of agents) agentOptions[agent] = { ...agentOptions[agent], reasoning: { ...agentOptions[agent]?.reasoning, [THOUGHT]: true } };
    const copy = await this.api("POST", "/api/harnesses", { ...harness, options, agentOptions });
    if (thought === "template" && (!agents.length || !agents.every((agent) => copy.agentOptions[agent]?.reasoning?.[THOUGHT] === true))) throw new Error(`LittleWhale did not keep ${THOUGHT} for every agent of the copied harness`);
    if (strictTools && copy.options[STRICT]?.strictTools !== strictTools) throw new Error(`LittleWhale did not keep strictTools ${strictTools} for the copied harness`);
    const workflow = await this.api("POST", "/api/workflows", { name, startId, edges, nodes: nodes.map((node) => (node.kind === "harness" ? { ...node, harnessId: copy.id } : node)) });
    return { workflowId: workflow.id, harnessId: copy.id };
  }

  /** Launches the workflow in a new project folder and gives it the task. Returns the run's ID and that folder. */
  async launch({ workflowId, model, task }) {
    const run = await this.api("POST", "/api/runs", { workflowId, name: "Mini Coder", logGroup: { name: "Mini Coder" }, environment: { name: "project" }, model });
    const { environments } = await this.api("GET", "/api/environments");
    await this.api("POST", `/api/runs/${run.id}/messages`, { text: task });
    return { id: run.id, folder: environments.find(({ id }) => id === run.environmentId).folder };
  }

  /**
   * Follows a run until it ends or `ended()` gives a reason. Returns `{outcome, detail}`: `answered`, `failed` (its
   * answer is an error), `paused`, `blocked` (it asks something nobody answers), `littlewhale-gone`, or the reason.
   */
  async follow(id, ended) {
    let misses = 0;
    let open = null;
    for (;;) {
      const reason = await ended();
      if (reason) return reason;
      if (!this.running) return { outcome: "littlewhale-gone", detail: "LittleWhale's server ended by itself" };
      const run = await this.api("GET", "/api/runs").then(({ runs }) => runs.find((item) => item.id === id), () => null);
      misses = run ? 0 : misses + 1;
      if (misses > 10) return { outcome: "littlewhale-gone", detail: "LittleWhale's server stopped answering" };
      if (run) {
        const last = run.messages.findLast((message) => message.from !== run.workflow.startId && !message.notice);
        if (run.status !== "running") return { outcome: run.status === "paused" ? "paused" : "ended", detail: run.messages.at(-1)?.text ?? null };
        if (run.turn && last) return { outcome: last.error ? "failed" : "answered", detail: last.text };
        // An approval nobody gives is refused by the engine after five minutes; what is still open later never closes.
        const asked = (await this.api("GET", `/api/runs/${id}/interactions`).catch(() => null))?.interactions?.[0] ?? null;
        open = asked && { asked, since: open?.asked.id === asked.id ? open.since : Date.now() };
        if (open && Date.now() - open.since > 600_000) return { outcome: "blocked", detail: JSON.stringify(asked) };
      }
      await this.#sleep(1000);
    }
  }
}
