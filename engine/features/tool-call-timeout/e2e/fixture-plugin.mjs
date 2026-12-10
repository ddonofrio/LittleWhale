// A test tool family's plugin: `nap` sleeps for the milliseconds it is given and stops when its signal aborts;
// `short_nap` does the same and declares a time limit of its own, `SHORT_NAP_MS`. Stands in for any tool that may
// run long, such as a server started in the foreground.
import { importDsh } from "../../../runtime/dsh.mjs";

export const name = "littlewhale-nap-fixture";
export const inject = ["tools"];

/** The time limit `short_nap` declares, in milliseconds. */
export const SHORT_NAP_MS = 300;

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export async function apply(ctx) {
  const { defineTool } = await importDsh("core/tools/lib/index.js");
  const nap = (name, extra = {}) =>
    defineTool({
      name,
      description: "Sleep for ms milliseconds, then answer how long it slept.",
      parameters: { ms: { type: "number", required: true, description: "How long to sleep, in milliseconds." } },
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      ...extra,
      execute: (args, exec) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(`Slept ${args.ms} ms.`), args.ms);
          exec.signal.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(exec.signal.reason);
          }, { once: true });
        }),
    });
  ctx.tools.register(nap("nap"));
  ctx.tools.register(nap("short_nap", { timeoutMs: SHORT_NAP_MS }));
}
