// Which project's wording an agent's prompt texts take: the `promptStyle` option of the system-prompt-assembly
// feature, read by every prompt feature that words a text differently for each project (project-instructions,
// environment-context, conversation-reminders). A pure function of a checked definition, like
// features/nudges/notices.mjs `placementOf`; it decides nothing else.

/** The values of `promptStyle`. */
export const PROMPT_STYLES = ["littlewhale", "deepseek", "kilo", "unsloth"];

/**
 * The prompt style of an agent: the agent's own `promptStyle`, else the definition's, else the definition's preset
 * (each preset's style is its own name), else `littlewhale`.
 * @param {{ preset?: string, options?: Record<string, Record<string, unknown>>, agentOptions?: Record<string, Record<string, Record<string, unknown>>> }} definition
 * @param {{ id: string }} agent
 * @returns {"littlewhale" | "deepseek" | "kilo" | "unsloth"}
 */
export function promptStyleOf(definition, agent) {
  const candidates = [
    definition?.agentOptions?.[agent?.id]?.["system-prompt-assembly"]?.promptStyle,
    definition?.options?.["system-prompt-assembly"]?.promptStyle,
    definition?.preset,
  ];
  return candidates.find((value) => PROMPT_STYLES.includes(value)) ?? "littlewhale";
}
