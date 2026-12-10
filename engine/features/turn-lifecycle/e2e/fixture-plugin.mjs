// A test tool family's plugin: `nap` sleeps for the milliseconds it is given and stops when its signal aborts, and
// `crash` kills the runtime process it runs in, as a runtime dying in the middle of a tool call would.
import { importDsh } from "../../../runtime/dsh.mjs";

export const name = "littlewhale-turn-fixture";
export const inject = ["tools"];

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export async function apply(ctx) {
  const { defineTool } = await importDsh("core/tools/lib/index.js");
  const output = { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] };
  ctx.tools.register(
    defineTool({
      name: "nap",
      description: "Sleep for ms milliseconds, then answer how long it slept.",
      parameters: { ms: { type: "number", required: true, description: "How long to sleep, in milliseconds." } },
      output,
      execute: (args, exec) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(`Slept ${args.ms} ms.`), args.ms);
          exec.signal.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(exec.signal.reason);
          }, { once: true });
        }),
    }),
  );
  ctx.tools.register(
    defineTool({
      name: "crash",
      description: "Kill the runtime.",
      parameters: {},
      output,
      execute: () =>
        new Promise(() => {
          // Let the call's start reach the session log first.
          setTimeout(() => process.kill(process.pid, "SIGKILL"), 100);
        }),
    }),
  );
}
