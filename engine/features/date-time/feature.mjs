// The date-time feature: where, if anywhere, an agent is told the date. Unsloth Studio puts one date line first in
// the system prompt, Kilo Code a `Today's date:` line in its environment block, DeepSeek Harness a clock message
// before steps every few minutes. The texts and rules are rules.mjs, the clock clock.mjs, and plugin.mjs applies
// them in each agent's preset.
import { PLACEMENTS, resolveTimeZone } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** Milliseconds in a minute. */
const MINUTE_MS = 60_000;

export default {
  id: "date-time",
  title: "Date and time",
  summary: "Where an agent is told the date: first in its system prompt, in the environment block, or in clock messages.",
  options: [
    {
      id: "datePlacement",
      kind: "select",
      perAgent: true,
      label: "Where the date goes",
      help: "Where the model reads today's date. A line first in the system prompt changes the prompt once a day; small models answer best with it there, and talk about the date when it trails a message.",
      choices: [
        { id: "system-first-line", label: "First line of the system prompt", help: "\"The current date is 2026-12-10.\" opens the system prompt." },
        { id: "env-block", label: "Environment block", help: "\"Today's date: Thu Dec 10 2026\" inside the <env> block." },
        { id: "clock-messages", label: "Clock messages", help: "A message with the time and the time elapsed before a step, at most once per refresh interval." },
        { id: "off", label: "Off", help: "The model is not told the date." },
      ],
      presets: { littlewhale: "system-first-line", deepseek: "clock-messages", kilo: "env-block", unsloth: "system-first-line" },
      from: { deepseek: "time-context", kilo: "Today's date in <env>", unsloth: "include_current_date_in_prompt" },
    },
    {
      id: "clockRefreshMinutes",
      kind: "number",
      min: 0,
      max: 1440,
      advanced: true,
      when: { option: "datePlacement", is: ["clock-messages"] },
      label: "Clock message interval (minutes)",
      help: "The fewest minutes between two clock messages in a session. 0 sends one before every step.",
      presets: { littlewhale: 10, deepseek: 10, kilo: 10, unsloth: 10 },
      from: { deepseek: "refreshIntervalMs (600000)" },
    },
    {
      id: "timeZone",
      kind: "text",
      maxLength: 64,
      advanced: true,
      label: "Time zone",
      help: "The IANA time zone the date is given in, such as Europe/Madrid. Empty uses this machine's zone.",
      presets: { littlewhale: "", deepseek: "", kilo: "", unsloth: "" },
      from: { deepseek: "timeZone", kilo: "the process's zone", unsloth: "the browser's zone, else the server's" },
    },
  ],
  behaviors: [
    { id: "first-line", text: "Under system-first-line, the system message's first line is \"The current date is YYYY-MM-DD.\" in the time zone.", on: "scripted" },
    { id: "one-date-line", text: "A date line already in the agent's prompt is removed, so the system prompt holds one date line, with today's date.", on: "scripted" },
    { id: "midnight", text: "After midnight in the time zone, the next request carries the new date as an update of the date section alone; the system message before it is unchanged.", on: "scripted" },
    { id: "clock-refresh", text: "Under clock-messages, two steps closer than the interval get one clock message, and two steps farther apart get one each.", on: "scripted" },
    { id: "env-date", text: "Under env-block, the environment block holds \"Today's date:\" as Kilo Code writes it.", on: "scripted" },
    { id: "off-no-date", text: "Under off, no date reaches the model.", on: "scripted" },
    { id: "live-date", text: "A live small model asked to write today's date writes the date its system prompt states.", on: "live" },
  ],
  /**
   * The row of each agent's preset.
   * @param {{ options: { clockRefreshMinutes: number, timeZone: string }, optionsFor: (agent: object) => { datePlacement: string } }} input
   */
  compile({ options, optionsFor }) {
    resolveTimeZone(options.timeZone ?? "");
    return {
      preset(agent) {
        const placement = optionsFor(agent).datePlacement;
        if (!PLACEMENTS.includes(placement) || placement === "off") return [];
        return [{ id: "littlewhale-date-time", name: PLUGIN, config: { placement, refreshMs: options.clockRefreshMinutes * MINUTE_MS, timeZone: options.timeZone ?? "" } }];
      },
    };
  },
};
