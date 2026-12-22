// The browser family: Unsloth Studio's browser tools, run in a browser the engine drives itself, one browser context
// per agent, through the family's plugin (plugin.mjs). A page is read as text with refs (page-agent.js), so a small
// model without vision can browse. The tools need a Chrome or Chromium on this machine, which compile picks; they are
// not offered, with a note, when the browser-agent-policy feature turns an agent's browser off or network-egress
// denies its network. The policy's options (features/browser-agent-policy/rules.mjs) and network-egress's website
// policy are the plugin's configuration; with the feature not mounted, its `littlewhale` values apply.
import { browserOptions, browserRefusal } from "../../features/browser-agent-policy/rules.mjs";
import { chromePrograms, firstPresent } from "./chrome.mjs";
import { TOOL_IDS } from "./texts.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** What every browser tool needs: one of the Chrome or Chromium programs of this platform. */
const NEEDS = { binary: chromePrograms() };

/**
 * Whether the run can have servers of its own, whose pages the browser opens: some agent runs shell commands under
 * the OS sandbox, whose launcher can tell which servers those commands started.
 * @param {{ agents?: { id: string, tools: string[] }[], agentOptions?: Record<string, Record<string, Record<string, unknown>>> }} definition
 * @param {Record<string, any>} options  every feature's options
 * @param {string} platform
 * @returns {boolean}
 */
export function hasServers(definition, options, platform) {
  if (platform === "win32" || !options["os-sandbox"]) return false;
  return (definition.agents ?? []).some((agent) => {
    const { sandbox } = { ...options["os-sandbox"], ...definition.agentOptions?.[agent.id]?.["os-sandbox"] };
    return agent.tools.includes("bash") && ["os-preferred", "os-required"].includes(sandbox);
  });
}

const LIVE = { id: "live", on: "live" };
const VALID = { id: "valid", on: "scripted" };
const INVALID = { id: "invalid-arguments", on: "scripted" };
const FAILURE = { id: "failure", on: "scripted" };
const BOUNDARY = { id: "boundary", on: "scripted" };

/** The classes of each tool (docs/testing.md, "Tools"). */
const CLASSES = {
  // `workspace`: a file of the environment; `history-moves`: back, forward, reload. `limits`: the visible part of a
  // long page. `watched`: a window the user watches, tested by hand.
  browser_navigate: [VALID, { id: "workspace", on: "scripted" }, { id: "history-moves", on: "scripted" }, INVALID, FAILURE, BOUNDARY, { id: "limits", on: "scripted" }, { id: "watched", on: "manual" }, LIVE],
  // `full-page` and `ref`: the whole page, one element's subtree. `shown-text`: words on a control that its name
  // leaves out. `limits`: the 24 000-character cap.
  browser_snapshot: [VALID, { id: "full-page", on: "scripted" }, { id: "ref", on: "scripted" }, { id: "shown-text", on: "scripted" }, FAILURE, { id: "limits", on: "scripted" }, LIVE],
  browser_find: [VALID, INVALID, LIVE],
  // `point`: x and y of a screenshot; `boundary`: a consequential click asks.
  browser_click: [VALID, { id: "point", on: "scripted" }, INVALID, FAILURE, BOUNDARY, LIVE],
  browser_move_mouse: [VALID, INVALID, LIVE],
  browser_drag: [VALID, INVALID, LIVE],
  // `submit`: Enter after typing; `boundary`: a password field is refused.
  browser_type: [VALID, { id: "submit", on: "scripted" }, INVALID, BOUNDARY, LIVE],
  // `checkbox`: a checkbox set by true or false.
  browser_select: [VALID, { id: "checkbox", on: "scripted" }, INVALID, FAILURE, LIVE],
  // `ref`: an element brought into view.
  // `wheel`: notches over a point, which the page takes.
  browser_scroll: [VALID, { id: "ref", on: "scripted" }, { id: "wheel", on: "scripted" }, INVALID, LIVE],
  // `any-key`: a letter, a sign, a function key, and keys together. `boundary`, here and for browser_hold_key: a
  // letter outside a field asks as an unlabelled click does.
  browser_press_key: [VALID, { id: "any-key", on: "scripted" }, INVALID, BOUNDARY, LIVE],
  // `together`: several keys held at once.
  browser_hold_key: [VALID, { id: "together", on: "scripted" }, INVALID, BOUNDARY, LIVE],
  // `boundary`: every script asks; `limits`: a long return value is cut.
  browser_evaluate: [VALID, INVALID, BOUNDARY, { id: "limits", on: "scripted" }, LIVE],
  // `failure`: a model that takes no images.
  // `kept`: the picture in a file, which another agent opens; `boundary`: a file outside the environment
  // (environment feature).
  browser_screenshot: [VALID, { id: "kept", on: "scripted" }, FAILURE, BOUNDARY, LIVE],
  // `boundary`: reading the history follows browserHistory.
  browser_history: [VALID, BOUNDARY, LIVE],
  // `switch`: the agent moves to another tab.
  browser_tabs: [VALID, { id: "switch", on: "scripted" }, FAILURE, LIVE],
};

export default {
  id: "browser",
  title: "Browser",
  tools: TOOL_IDS.map((id) => ({
    id,
    when: "the harness gives it a browser (browser-agent-policy browserAgent) and its network is not denied (network-egress shellNetwork)",
    needs: NEEDS,
    ...(["browser_snapshot", "browser_find", "browser_screenshot", "browser_history", "browser_tabs"].includes(id) ? { readOnly: true } : {}),
    // The file a screenshot is kept in, checked as a file tool's.
    ...(id === "browser_screenshot" ? { paths: ["path"], writes: ["path"] } : {}),
    classes: CLASSES[id],
  })),
  /**
   * The row of one agent's preset that registers its browser tools, or a note when the harness withholds them.
   * @param {{ definition: object, agent: { id: string, name: string }, tools: string[], options: Record<string, any>, binaries?: (name: string) => boolean, platform?: string }} input
   */
  compile({ definition, agent, tools, options, binaries = () => true, platform = process.platform }) {
    const own = browserOptions(definition, agent, options);
    const reason = browserRefusal(own);
    if (reason) return { notes: tools.map((id) => `The tool ${id} is not offered to ${agent.name}: ${reason}.`) };
    const executable = firstPresent(chromePrograms(platform), binaries);
    if (!executable) return { notes: tools.map((id) => `The tool ${id} is not offered to ${agent.name}: it needs Chrome or Chromium, and this machine has neither.`) };
    return {
      preset: [{
        id: "littlewhale-browser",
        name: PLUGIN,
        config: { tools, executable, headless: own.mode !== "visible", rules: own.rules, history: own.history, localOrigins: own.localOrigins, fileScripts: own.fileScripts, servers: hasServers(definition, options, platform), policy: own.policy },
      }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
