// The session-titles feature: a short title for each session a client can list. A root session takes a title from
// the first words of its first message at once (DeepSeek Harness's fallback), then one written by the auxiliary
// model: from the first message (DeepSeek Harness's first-prompt provider) or once the conversation has substance
// (Kilo Code's deferred title). A subagent's session is titled after what it was launched to do. The rules are
// rules.mjs; plugin.mjs writes the deferred and the subagents' titles; DeepSeek Harness's title service keeps them.
import { auxiliaryRoute } from "../auxiliary-model/rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** DeepSeek Harness's title service (`@deepseek-ai/dsh-session-title`), with its fallback's limits from its base profile. */
export const TITLE_SERVICE = { fallbackMaxWords: 5, fallbackMaxBytes: 40, maxTitleBytes: 80 };

/**
 * The most bytes a deferred title may take: Kilo Code's 100 characters, at the four bytes UTF-8 gives the widest.
 * The service's own 80 bytes would cut Kilo Code's titles short.
 */
export const DEFERRED_MAX_TITLE_BYTES = 400;

/**
 * DeepSeek Harness's first-prompt provider (`@deepseek-ai/dsh-session-title-first-prompt-llm`) as its base profile
 * configures it: about five words or ten CJK characters, a 4096-byte input, a 4096-token ceiling on the answer, and a
 * minute to answer.
 */
export const FIRST_PROMPT = { targetWords: 5, targetCjkCharacters: 10, maxInputBytes: 4096, maxOutputTokens: 4096, timeoutMs: 60000 };

export default {
  id: "session-titles",
  title: "Session titles",
  summary: "A short title for each session, from its first words, then from a small model.",
  options: [
    {
      id: "sessionTitles",
      kind: "select",
      label: "Session titles",
      help: "How a session gets its title. Every choice but off titles it at once from the first words of its first message, and titles a subagent's session after what it was launched to do; a model then writes a better title, at the cost of one auxiliary request (the auxiliary model's, or the agent's own).",
      choices: [
        { id: "off", label: "Off", help: "Sessions have no title; a client names them." },
        { id: "first-prompt", label: "From the first message", help: "Right after the first message, the model titles the session from it." },
        { id: "deferred", label: "When there is substance", help: "At the end of a turn, once there is a second message, a tool that ran, or a first message of 200 characters, the model titles the session from the recent messages and what the tools found; up to four tries." },
      ],
      presets: { littlewhale: "off", deepseek: "first-prompt", kilo: "deferred", unsloth: "off" },
      from: { deepseek: "session-title with session-title-first-prompt-llm", kilo: "deferred title at turn end (KiloSessionTitle)", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "first-prompt-title", text: "With first-prompt, the first message brings one auxiliary request and a title event, and the agent's own request does not wait for it.", on: "scripted" },
    { id: "fallback-first-words", text: "A session is titled at once from the first words of its first message.", on: "scripted" },
    { id: "deferred-waits", text: "With deferred, a one-line first message brings no title request until a second message or a tool that ran.", on: "scripted" },
    { id: "think-stripped", text: "A deferred title answered inside <think>…</think> is the text after it, its first line, at most 100 characters.", on: "scripted" },
    { id: "four-attempts", text: "With deferred, four failed title requests bring no fifth.", on: "scripted" },
    { id: "child-title", text: "A subagent's session is titled \"<description> (@<agent> subagent)\".", on: "scripted" },
  ],
  /**
   * The title service and, by the option, DeepSeek Harness's first-prompt provider or this feature's plugin.
   * @param {{ definition: object, options: { sessionTitles: string }, routes: Record<string, string> }} input
   */
  compile({ definition, options, routes = {} }) {
    if (options.sessionTitles === "off") return {};
    // The auxiliary model the harness names, when the auxiliary-model feature is mounted; else the agent's own.
    const route = auxiliaryRoute(definition.options?.["auxiliary-model"]?.auxiliaryModel, definition, routes);
    const deferred = options.sessionTitles === "deferred";
    const root = [{ id: "lw-session-title", name: "@deepseek-ai/dsh-session-title", config: { ...TITLE_SERVICE, ...(deferred ? { maxTitleBytes: DEFERRED_MAX_TITLE_BYTES } : {}) } }];
    if (!deferred) root.push({ id: "lw-session-title-llm", name: "@deepseek-ai/dsh-session-title-first-prompt-llm", config: { ...FIRST_PROMPT, ...(route ? { provider: route.provider, model: route.model } : {}) } });
    root.push({ id: "littlewhale-session-titles", name: PLUGIN, config: { mode: options.sessionTitles, route } });
    return { root };
  },
};
