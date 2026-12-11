// The render family's Cordis plugin, mounted in the agent's preset beside DeepSeek Harness's `tool-present`: when
// `present` succeeds it asks the client to show the presented files, as a `show` event with `what: "file"`. The
// files are recorded in the session log by `tool-present` itself (`deliverables/presented`); this plugin adds only
// the event a client draws from.
import { fileShow } from "../../runtime/shown-files.mjs";
import { filesOfPresent } from "./show.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-render";

/** The tool registry, whose results this plugin watches, and the bridge to the host. */
export const inject = ["tools", "littlewhale"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export function apply(ctx) {
  ctx.on("tools/result", async (exec, result) => {
    if (exec.name !== "present" || result.isError) return;
    const files = filesOfPresent(result.value);
    if (!files.length) return;
    const show = await fileShow({ session: exec.agent?.session?.id, base: ctx.littlewhale.paths.environment, files });
    if (show) ctx.littlewhale.emit("show", show);
  });
}
