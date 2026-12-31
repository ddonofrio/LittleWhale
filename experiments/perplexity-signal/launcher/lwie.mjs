// LWIE as the launcher sees it: the models it lists, and the commands of the configuration that start and stop it.

import { join } from "node:path";
import { runShell, startProgram } from "./processes.mjs";

/** The models LWIE lists, or null when it does not answer. */
export async function modelsAt(url, ms = 10_000) {
  try {
    const reply = await fetch(`${url}/v1/models`, { signal: AbortSignal.timeout(ms) });
    return reply.ok ? ((await reply.json()).data ?? []) : null;
  } catch {
    return null;
  }
}

/** The LWIE of a batch: one that already runs, which is left running, or one started and stopped by the settings' commands. */
export class Lwie {
  #program = null;

  /** @param {object} settings @param {{folder: string, log: Function, sleep: Function}} batch */
  constructor(settings, { folder, log, sleep }) {
    Object.assign(this, { url: settings.lwie, settings, folder, log, sleep });
  }

  /** Makes sure that LWIE serves the model with the context asked for. Returns the model as LWIE lists it. */
  async ready() {
    let models = await modelsAt(this.url);
    const { lwieStart, lwieRepo, lwieWait } = this.settings;
    // One that this launcher started and that lost its model is started again; one of someone else is not touched.
    if (!models || (this.#program && !models.length)) {
      models = null;
      if (!lwieStart) throw new Error(`Nothing answers at ${this.url}/v1/models, and no command to start LWIE was given (--lwie-start)`);
      await this.stop();
      this.log(`starting LWIE: ${lwieStart}`);
      this.#program = await startProgram("/bin/sh", ["-c", lwieStart], { cwd: lwieRepo, log: join(this.folder, "lwie.log") });
      const end = Date.now() + lwieWait * 60_000;
      while (!models?.length) {
        if (this.#program.failed) throw new Error(`The command that starts LWIE failed before LWIE listed a model. What it said is in ${join(this.folder, "lwie.log")}`);
        if (Date.now() > end) throw new Error(`LWIE listed no model within ${lwieWait} minutes. What it said is in ${join(this.folder, "lwie.log")}`);
        await this.sleep(500);
        models = await modelsAt(this.url);
      }
    }
    return this.#chosen(models);
  }

  #chosen(models) {
    const { model: wanted, context } = this.settings;
    if (!models.length) throw new Error(`LWIE answers at ${this.url} but has no model loaded. Load one, or stop LWIE so that the launcher starts it`);
    const model = wanted ? models.find(({ id }) => id === wanted) : models[0];
    if (!model) throw new Error(`LWIE serves ${models.map(({ id }) => id).join(", ")}, not ${wanted}`);
    // What the loaded model holds can be a few tokens less than the setting.
    if (!(model.context_length <= context && model.context_length > context - 64)) {
      throw new Error(`${model.id} is loaded with a context of ${model.context_length} tokens, not ${context}. The context is a load setting of LWIE (-c ${context}): eject the model and load it again`);
    }
    return model;
  }

  /** What the configured command says of LWIE's settings, for the manifest. */
  async info() {
    const { lwieInfo, lwieRepo } = this.settings;
    return lwieInfo ? { command: lwieInfo, ...(await runShell(lwieInfo, { cwd: lwieRepo })) } : null;
  }

  /** Stops the LWIE this launcher started; one that ran before is left alone. */
  async stop() {
    if (!this.#program) return;
    const { lwieStop, lwieRepo } = this.settings;
    if (lwieStop) {
      // LWIE's daemon outlives the program that started it, and takes up to three minutes to let its model go.
      const { code, output } = await runShell(lwieStop, { cwd: lwieRepo, ms: 200_000 });
      this.log(`stopping LWIE: ${lwieStop}${code === 0 ? "" : ` ended with ${code}: ${output}`}`);
    }
    await this.#program.stop();
    this.#program = null;
  }
}
