// The render family's tools that the client draws, as a Cordis plugin in the agent's preset: `chart` (Kilo Code's)
// and `render_html` (Unsloth Studio's). Each checks what the model gave as its project does (chart.mjs, html.mjs),
// asks the client to draw it with a `show` event that carries everything the client needs, and returns what its
// project returns. Whether the client draws charts or pages is compile's question (family.mjs).
import { readFileSync } from "node:fs";
import { importDsh } from "../../runtime/dsh.mjs";
import { chartOf } from "./chart.mjs";
import { pageOf, renderedText, SANDBOX } from "./html.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-render-tools";

/** The tool registry, and the bridge to the host. */
export const inject = ["tools", "littlewhale"];

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** A vendored tool's description and parameters, as its project defines them, from the prompt and tool libraries. */
function vendored(prompt, file) {
  const description = readFileSync(new URL(`prompts/${prompt}`, ROOT), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").split(/\n## Parameters\b/)[0].trim();
  const { parameters } = JSON.parse(readFileSync(new URL(`tools/${file}`, ROOT), "utf8"));
  return { description, parameters: Object.fromEntries(parameters.map((item) => [item.name, { type: item.type, ...(item.required ? { required: true } : {}), description: item.description }])) };
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[] }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const output = { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] };
  const sessionOf = (exec) => exec.agent?.session?.id ?? null;

  if (config.tools.includes("chart")) {
    ctx.tools.register(
      defineTool({
        name: "chart",
        ...vendored("vendor/kilo/tools/chart.md", "vendor/kilo/media/chart.json"),
        output,
        async execute(args, exec) {
          const out = chartOf(args ?? {});
          if (out.error) throw new HarnessError(out.error, "CHART");
          ctx.littlewhale.emit("show", { what: "chart", session: sessionOf(exec), call: exec.callId ?? null, library: "chart.js@4", ...out.chart });
          return JSON.stringify(out.chart.spec);
        },
      }),
    );
  }

  if (config.tools.includes("render_html")) {
    ctx.tools.register(
      defineTool({
        name: "render_html",
        ...vendored("vendor/unsloth-studio/tools/render-html.md", "vendor/unsloth-studio/media/render-html.json"),
        output,
        async execute(args, exec) {
          const out = pageOf(args ?? {});
          if (out.error) throw new HarnessError(out.error, "RENDER_HTML");
          ctx.littlewhale.emit("show", { what: "html", session: sessionOf(exec), call: exec.callId ?? null, sandbox: SANDBOX, ...out.page });
          return renderedText(out.page.title);
        },
      }),
    );
  }
}
