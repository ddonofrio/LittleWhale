// The computer family: Unsloth Studio's `computer` tool, which sees and controls this computer's desktop while the
// user watches, registered in each agent's preset (tool.mjs) and run by the family's root plugin (plugin.mjs)
// through a desktop driver behind the interface of driver.mjs:
// the Cua Driver DeepSeek Harness installs (cua.mjs), or, for tests, a stand-in that records what it is asked and
// answers with screens a test describes (stand-in.mjs). The tool needs macOS; compile leaves it out, with a note, for
// an agent the computer-use-policy feature does not let use the computer, or whose models see no images, and the
// plugin leaves it out, with a notice, when the system has not given the engine's program the Accessibility and
// Screen Recording permissions. The policy's options (features/computer-use-policy/rules.mjs) are the plugin's
// configuration; with the feature not mounted, its `littlewhale` values apply.
import { computerOptions, computerRefusal, coordinateMode } from "../../features/computer-use-policy/rules.mjs";

/** The family's root plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The family's preset plugin, which registers the tool for one agent. */
export const TOOL_PLUGIN = new URL("./tool.mjs", import.meta.url).href;

/** The real driver, when compile is given none: the Cua Driver of DeepSeek Harness's experimental plugin. */
export const REAL_DRIVER = { kind: "cua" };

const scripted = (id) => ({ id, on: "scripted" });
const manual = (id) => ({ id, on: "manual" });

export default {
  id: "computer",
  title: "Computer",
  tools: [
    {
      id: "computer", when: "the harness lets it use the computer (computer-use-policy computerUse) and one of its models sees images",
      // The Cua Driver's tools and its permission checks are macOS's; on Windows and Linux it is not offered.
      needs: { platform: "darwin" },
      classes: [
        scripted("valid"),
        // `chain`: actions in `then`; `zoom`: an enlarged part of the screen; `keyboard`: typing and key chords;
        // `pointer`: drag, scroll, move, and right and double clicks; `open-app`: an app opened by name; `dialect`:
        // arguments as Anthropic's computer tool and other models write them.
        scripted("chain"), scripted("zoom"), scripted("keyboard"), scripted("pointer"), scripted("open-app"), scripted("dialect"),
        scripted("invalid-arguments"),
        // The driver's own failure, such as an app that does not open.
        scripted("failure"),
        // A call that needs the user's approval is asked about (computer-use-policy's behaviors cover the rest).
        scripted("boundary"),
        // At most 8 actions and 4000 characters of text in a call.
        scripted("limits"),
        { id: "live", on: "live" },
        // The real desktop, through the Cua Driver: by hand, engine/docs/manual-tests.md.
        manual("real-screenshot"), manual("real-click"), manual("real-type"), manual("real-corner"), manual("real-permissions"),
      ],
    },
  ],
  /**
   * The root row that registers `computer`, or a note when the harness withholds it from the agent.
   * @param {{ definition: object, agent: { id: string, name: string, models?: object[] }, tools: string[], options: Record<string, any>, driver?: object }} input
   *   `driver`: the driver the plugin uses, `{ kind: "cua" }` by default; a test gives a stand-in (stand-in.mjs)
   */
  compile({ definition, agent, tools, options, driver = REAL_DRIVER }) {
    const own = computerOptions(definition, agent, options);
    const reason = computerRefusal(own, agent);
    if (reason) return { notes: tools.map((id) => `The tool ${id} is not offered to ${agent.name}: ${reason}.`) };
    // Harness-wide options, so every agent's root row is the same and mounted once.
    const all = computerOptions(definition, null, options);
    // The coordinates of the agent's first model that sees images: the description the model reads depends on them.
    const model = (agent.models ?? []).find((item) => (item.input ?? ["text"]).includes("image")) ?? agent.models?.[0];
    return {
      root: [{
        id: "littlewhale-computer",
        name: PLUGIN,
        config: { coordinates: all.coordinates, allowedApps: all.allowedApps, blockedApps: all.blockedApps, grantIdleMinutes: all.grantIdleMinutes, driver },
      }],
      preset: [{ id: "littlewhale-computer-tool", name: TOOL_PLUGIN, config: { mode: coordinateMode(all.coordinates, model?.modelId ?? "") } }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
