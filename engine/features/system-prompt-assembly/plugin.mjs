// The system-prompt-assembly feature's Cordis plugin, mounted in each agent's preset. It registers the harness
// identity the agent's `harnessIdentity` names, and joins DeepSeek Harness's `system-prompt/assemble` waterfall in
// the agent's scope twice over: before the other listeners, it sets the agent-prompt section (the persona prefix)
// to the agent's prompt as literal text, or to the fallback its `fallbackPrompt` names (prompts.mjs); after them,
// it places every section in the slot order `sectionOrder` names (sections.mjs). DeepSeek Harness appends only
// changed sections to the session log, so an unchanged assembly writes nothing.
import { createClock } from "../date-time/clock.mjs";
import { agentPromptSection, DSH_IDENTITY, KILO_SOUL_FILE, readKiloPrompt } from "./prompts.mjs";
import { HARNESS_IDENTITY, PERSONA_PREFIX, placedOrder, SECTIONS } from "./sections.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-system-prompt-assembly";

/** DeepSeek Harness's prompt registry. */
export const inject = ["systemPrompt"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx  the agent preset's context
 * @param {{ harnessIdentity: string, fallbackPrompt: string, sectionOrder: string, promptVariables: boolean, prompt: string, agentName: string,
 *   providers: Record<string, string>, timeZone?: string, clockFile?: string }} config  `providers`: runtime route → the definition's provider id
 */
export function apply(ctx, config) {
  const clock = createClock(config.clockFile);
  if (config.harnessIdentity === "deepseek") {
    ctx.systemPrompt.section({ name: HARNESS_IDENTITY, order: -1000, text: DSH_IDENTITY, interpolate: false });
  } else if (config.harnessIdentity === "kilo-soul") {
    const soul = readKiloPrompt(KILO_SOUL_FILE);
    ctx.systemPrompt.section({ name: SECTIONS.identity.name, order: SECTIONS.identity.order, text: soul, interpolate: false });
  }

  ctx.on("system-prompt/assemble", async (assembly, context, next) => {
    // Before the other listeners: they read and edit the agent's prompt as this sets it.
    const persona = assembly.sections.find((section) => section.name === PERSONA_PREFIX);
    if (persona) {
      const route = context.modelSelection ?? context.agent?.model?.current?.();
      const chosen = agentPromptSection({
        prompt: config.prompt,
        name: config.agentName,
        fallbackPrompt: config.fallbackPrompt,
        promptVariables: config.promptVariables,
        modelId: route?.model ?? "",
        providerId: config.providers?.[route?.provider] ?? route?.provider ?? "",
        now: clock.now(),
        timeZone: config.timeZone || undefined,
      });
      persona.text = chosen.text;
      persona.interpolate = chosen.interpolate;
    }
    const out = await next();
    // After them: every section, theirs included, takes its slot's place.
    for (const section of out.sections) section.order = placedOrder(section, config.sectionOrder);
    return out;
  });
}
