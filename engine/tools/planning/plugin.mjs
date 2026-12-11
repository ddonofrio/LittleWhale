// The planning family's Cordis plugin, mounted in an agent's preset when it has `read_plans`: it registers the tool
// with the library's description and parameters. Plans are read through the todo-list feature's `littlewhaleTodos`
// service and agents named through the agent-definition feature's `littlewhaleAgents` registry; the plan of an agent
// that stopped before its node last closed comes from swarm-shared-state's record of it. `todo_write` is
// DeepSeek Harness's own plugin, mounted by family.mjs. Ported from web/runtime/cordis/swarm-tools.mjs.
import { readFileSync } from "node:fs";
import { importDsh } from "../../runtime/dsh.mjs";
import { unknownAgentText } from "../../features/agent-messaging/rules.mjs";
import { plansText } from "../../features/todo-list/rules.mjs";
import { descriptionOf, parametersOf } from "../agents/texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-planning-tools";

/** The tool registry, the agent registry, and the plans. */
export const inject = ["tools", "littlewhaleAgents", "littlewhaleTodos"];

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/**
 * read_plans' description and parameters, from its prompt file and its library file.
 * @returns {{ description: string, parameters: Record<string, object> }}
 */
export function readPlansTool() {
  const description = descriptionOf(readFileSync(new URL("prompts/littlewhale/tools/read-plans.md", ROOT), "utf8"));
  const { parameters } = JSON.parse(readFileSync(new URL("tools/littlewhale/planning/read-plans.json", ROOT), "utf8"));
  return { description, parameters: parametersOf(parameters) };
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export async function apply(ctx) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const registry = ctx.littlewhaleAgents;
  const todos = ctx.littlewhaleTodos;
  const { description, parameters } = readPlansTool();

  ctx.tools.register(
    defineTool({
      name: "read_plans",
      description,
      parameters,
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        if (!exec.agent) throw new HarnessError("read_plans needs a calling agent.", "NO_AGENT");
        const asked = args?.agent || undefined;
        // Agents a node of this id recorded as they stopped, before it was last closed (swarm-shared-state).
        const departed = ctx.get("littlewhaleSwarmState")?.departed;
        const planOf = (instance) => (registry.instanceOf(instance.session) ? todos.of(instance.session) : (departed?.get(instance.session)?.plan ?? null));
        let instances;
        if (asked) {
          const live = registry.byName(asked);
          const recorded = departed?.byName(asked);
          const instance = live ?? (recorded && !registry.instanceOf(recorded.session) ? recorded : undefined);
          if (!instance) throw new HarnessError(unknownAgentText(asked), "UNKNOWN_AGENT");
          instances = [instance];
        } else {
          // Every agent of the caller's swarm, the caller included, and those recorded whose names no live agent took.
          const own = registry.instanceOf(exec.agent);
          const inSwarm = (instance) => !own?.swarmId || instance.swarmId === own.swarmId;
          const live = registry.list().filter(inSwarm);
          const names = new Set(live.map((instance) => instance.name));
          const recorded = [...new Set((departed?.list() ?? []).map((record) => record.name))]
            .filter((name) => !names.has(name))
            .map((name) => departed.byName(name))
            .filter((record) => inSwarm(record) && !registry.instanceOf(record.session));
          instances = [...recorded, ...live];
        }
        return plansText(instances.map((instance) => ({ name: instance.name, todos: planOf(instance) })), asked);
      },
    }),
  );
}
