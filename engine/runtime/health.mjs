// Tells the host whether the runtime loaded as compiled: every row the engine inserted is active, no row failed,
// no plugin waits for a service nobody provides, and every agent preset is whole. It reports once loading has
// settled and again whenever a row changes state. The host's `engine.open` waits for a healthy report and refuses
// the node with RUNTIME_UNHEALTHY otherwise (host/node.mjs). The report is a pure function of the loader's entries.

/** Cordis plugin name. */
export const name = "littlewhale-health";

/** The bridge service, which carries the report. */
export const inject = ["littlewhale"];

/** Cordis fiber states, as the loader numbers them. */
export const STATE = { PENDING: 0, LOADING: 1, ACTIVE: 2, FAILED: 3, DISPOSED: 4 };

/** Longest wait for loading to settle before the report goes out as it stands, in milliseconds. */
export const SETTLE_MS = 15_000;

/**
 * One row of the loader, as the report reads it.
 * @typedef {object} RowView
 * @property {string} id  the entry's id; a row inside another row's group is `<group>:<row>`
 * @property {boolean} disabled
 * @property {number | null} state  a STATE value; null when the row has no fiber yet
 * @property {string | null} error  the message a failed row threw
 * @property {string[]} missing  the services a pending row waits for
 */

/**
 * The health report of a runtime.
 * @param {RowView[]} views  every row of the loader
 * @param {{ rows: string[], presets: string[], broken?: Record<string, string>, known?: string[] }} expected
 *   `rows`: the ids the engine inserted at the root; `presets`: the agent presets it compiled;
 *   `broken`: the registry's diagnostic of each broken preset; `known`: presets the registry lists
 * @returns {{ ok: boolean, rows: { id: string, state: string, error: string | null }[], pending: string[] }}
 */
export function healthReport(views, { rows, presets, broken = {}, known = presets }) {
  const expected = new Set(rows);
  const top = (id) => id.split(":")[0];
  const report = [];
  const pending = [];
  for (const view of views) {
    if (view.disabled) continue;
    const ours = expected.has(top(view.id));
    if (view.state === STATE.FAILED) {
      report.push({ id: view.id, state: "failed", error: view.error ?? "The row failed without a message." });
    } else if (ours && view.state === STATE.PENDING && view.missing.length) {
      report.push({ id: view.id, state: "pending", error: `It waits for the service${view.missing.length > 1 ? "s" : ""} ${view.missing.join(", ")}, which nothing provides.` });
      pending.push(view.id);
    } else if (ours && (view.state === STATE.LOADING || view.state === null || view.state === STATE.PENDING)) {
      pending.push(view.id);
    }
  }
  for (const id of rows) {
    if (!views.some((view) => view.id === id)) report.push({ id, state: "missing", error: "The runtime did not load this row." });
  }
  for (const id of presets) {
    if (Object.hasOwn(broken, id)) report.push({ id: `preset:${id}`, state: "failed", error: `The agent preset ${id} is broken: ${broken[id].split("\n").join("; ")}` });
    else if (!known.includes(id)) report.push({ id: `preset:${id}`, state: "missing", error: `The agent preset ${id} is not registered.` });
  }
  const loading = pending.filter((id) => !report.some((row) => row.id === id));
  return { ok: report.length === 0 && loading.length === 0, rows: report, pending: loading };
}

/** The root group the patch's rows load in, which every entry id starts with. */
const ROOT_GROUP = "include:";

/**
 * A loader entry's id as the patch names it: without the root group's prefix.
 * @param {{ id?: string, options?: { id?: string } }} entry
 * @returns {string}
 */
export function rowId(entry) {
  const id = String(entry.id ?? entry.options?.id ?? "");
  return id.startsWith(ROOT_GROUP) ? id.slice(ROOT_GROUP.length) : id;
}

/** A loader entry as a RowView. */
function viewOf(entry) {
  const fiber = entry.fiber;
  const id = rowId(entry);
  let missing = [];
  if (fiber && fiber.state === STATE.PENDING && fiber.inject) {
    missing = Object.keys(fiber.inject).filter((service) => {
      try {
        return fiber.ctx.get(service) === undefined;
      } catch {
        return true;
      }
    });
  }
  return {
    id,
    disabled: Boolean(entry.disabled ?? entry.options?.disabled),
    state: fiber ? fiber.state : null,
    error: fiber?.state === STATE.FAILED ? errorOf(fiber) : null,
    missing,
  };
}

/** The message a failed fiber threw, as far as it was kept. */
function errorOf(fiber) {
  const error = fiber.error ?? fiber._error ?? fiber.entry?.error;
  return error ? String(error.message ?? error) : null;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ rows: string[], presets: string[] }} config
 */
export function apply(ctx, config) {
  let settled = false;
  let last = "";
  const report = async () => {
    const views = [...ctx.loader.entries()].map(viewOf);
    // A failed fiber keeps its error behind `await()`; read it there when the fiber does not show it.
    for (const entry of ctx.loader.entries()) {
      const view = views.find((item) => item.id === rowId(entry));
      if (view && view.state === STATE.FAILED && !view.error && entry.fiber?.await) {
        try {
          await entry.fiber.await();
        } catch (error) {
          view.error = String(error?.message ?? error);
        }
      }
    }
    const registry = ctx.get("agentPresets");
    const listed = registry ? await registry.list() : [];
    const health = healthReport(views, {
      rows: config.rows ?? [],
      presets: config.presets ?? [],
      broken: Object.fromEntries(listed.filter((preset) => preset.broken).map((preset) => [preset.id, preset.broken])),
      known: registry ? listed.map((preset) => preset.id) : (config.presets ?? []),
    });
    const text = JSON.stringify(health);
    if (text === last) return;
    last = text;
    ctx.littlewhale.notify("health", health);
  };
  let queued = false;
  const schedule = () => {
    if (!settled || queued) return;
    queued = true;
    setImmediate(() => {
      queued = false;
      report().catch((error) => process.stderr.write(`littlewhale-health: ${error?.message ?? error}\n`));
    });
  };
  ctx.on("internal/status", schedule);
  ctx.effect(() => {
    let timer;
    const settle = Promise.race([ctx.loader.await?.() ?? Promise.resolve(), new Promise((resolve) => (timer = setTimeout(resolve, SETTLE_MS)))]);
    settle.then(() => {
      clearTimeout(timer);
      settled = true;
      schedule();
    });
    return () => clearTimeout(timer);
  });
}
