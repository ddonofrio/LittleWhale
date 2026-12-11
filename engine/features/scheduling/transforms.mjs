// The scheduling feature's gateway transform: in a scheduled run under `unattendedTools: read-only-web-mcp`, the
// request offers only web search and MCP tools. The plugin marks such a run's requests with the field `FIELD`; the
// transform keeps the tools rules.mjs keeps and leaves every other request untouched.
import { keptUnattended } from "./rules.mjs";

/** The request field the plugin sets on a scheduled run's requests whose tools are narrowed. */
export const FIELD = "littlewhaleUnattendedTools";

/** Keeps only web search and MCP tools in a marked request. */
export const unattendedToolsTransform = {
  id: "scheduling-unattended-tools",
  applies: (context) => context.fields?.[FIELD] === true,
  request(body) {
    if (!Array.isArray(body.tools)) return;
    body.tools = body.tools.filter((tool) => keptUnattended(String(tool?.function?.name ?? tool?.name ?? "")));
    if (!body.tools.length) {
      delete body.tools;
      delete body.tool_choice;
      delete body.parallel_tool_calls;
    }
  },
};
