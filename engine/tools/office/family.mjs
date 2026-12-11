// The office family: `office_render`, `office_convert`, and `office_recalculate`, which render, convert, and
// recalculate Word, Excel, and PowerPoint documents, on DeepSeek Harness's own `tool-office` over its `office-kit`
// service. The kit runs LibreOffice compiled to WebAssembly in the runtime, so no office program need be installed.
// Both are mounted in the agent's preset, the kit in a group of its own, with the family's plugin (plugin.mjs),
// which makes the tools available without loading an Office skill first.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_VENDOR } from "../../runtime/dsh.mjs";
import { OFFICE_TOOLS, ownName } from "./plugin.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The group's id in an agent's preset. */
export const GROUP_ID = "lw-office";

/** How long the kit keeps a converted file, in milliseconds: an hour, long enough to copy it with the shell. */
export const OUTPUT_RETENTION_MS = 60 * 60 * 1000;

/**
 * The rows of an agent's preset for its office tools.
 * @param {{ tools: string[], outputs: string, vendor?: string }} input  `outputs` is the folder converted files
 *   are written to
 * @returns {object[]}
 */
export function officeRows({ tools, outputs, vendor = DEFAULT_VENDOR }) {
  return [
    {
      id: GROUP_ID,
      name: "cordis:group",
      group: true,
      isolate: { officeKit: true },
      config: [
        { id: "lw-office-kit", name: "@deepseek-ai/dsh-office-kit", config: { outputDirectory: outputs, outputRetentionMs: OUTPUT_RETENTION_MS } },
        { id: "lw-tool-office", name: "@deepseek-ai/dsh-tool-office" },
        { id: "littlewhale-office-tools", name: PLUGIN, config: { tools, scopeModule: pathToFileURL(join(vendor, "packages/core/scope/lib/index.js")).href } },
      ],
    },
  ];
}

const LIVE = { id: "live", on: "live" };

export default {
  id: "office",
  title: "Office documents",
  tools: [
    { id: "office_render", paths: ["input"], classes: [{ id: "valid", on: "scripted" }, { id: "pages", on: "scripted" }, { id: "invalid-arguments", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "boundary", on: "scripted" }, LIVE] },
    { id: "office_convert", paths: ["input"], classes: [{ id: "valid", on: "scripted" }, { id: "invalid-arguments", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "boundary", on: "scripted" }, LIVE] },
    { id: "office_recalculate", paths: ["input"], classes: [{ id: "valid", on: "scripted" }, { id: "invalid-arguments", on: "scripted" }, LIVE] },
  ],
  /**
   * The rows of one agent's preset for the office tools it has.
   * @param {{ agent: { id: string }, tools: string[], paths: { node: string }, vendor?: string }} input
   */
  compile({ agent, tools, paths, vendor }) {
    return {
      preset: officeRows({ tools: tools.filter((id) => OFFICE_TOOLS.includes(id)), outputs: join(paths.node, "office", agent.id), vendor }),
      surface: Object.fromEntries(tools.map((id) => [id, { from: ownName(id) }])),
    };
  },
};
