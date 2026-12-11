// The mcp family: DeepSeek Harness's three resource tools (`list_mcp_resources`, `list_mcp_resource_templates`,
// `read_mcp_resource`, registered by its `mcp-resources` service, which the base profile mounts, in the preset of each
// agent the mcp feature starts a server for) and LittleWhale's `mcp_tool_search` (search.mjs, registered by the mcp
// feature's plugin, which knows the agent's servers and whether their tools are deferred). The family puts the tools
// an agent lists on its surface, and says so in a note when the agent is given no MCP server to use them on. The mcp
// feature's own tools, `mcp__<server>__<tool>`, are not library tools: they join the surface by prefix.
import { serversOf } from "../../features/mcp/rules.mjs";

export default {
  id: "mcp",
  title: "MCP",
  tools: [
    {
      id: "list_mcp_resources", when: "it is given an MCP server that the harness starts", readOnly: true,
      // `failure`: a server the agent is not given.
      classes: [{ id: "valid", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "live", on: "live" }],
    },
    {
      id: "list_mcp_resource_templates", when: "it is given an MCP server that the harness starts", readOnly: true,
      classes: [{ id: "valid", on: "scripted" }, { id: "live", on: "live" }],
    },
    {
      id: "read_mcp_resource", when: "it is given an MCP server that the harness starts", readOnly: true,
      // `boundary`: a URI the server does not list; `failure`: a listed template whose resource the server cannot read.
      classes: [{ id: "valid", on: "scripted" }, { id: "boundary", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "live", on: "live" }],
    },
    {
      id: "mcp_tool_search", when: "it is given an MCP server that the harness starts", readOnly: true,
      // `failure`: no tool matches; `limits`: the matches are too large for the window, and the limit caps a search.
      classes: [{ id: "valid", on: "scripted" }, { id: "invalid-arguments", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "limits", on: "scripted" }, { id: "live", on: "live" }],
    },
  ],
  /**
   * The surface of the tools an agent lists, or a note when none of its MCP servers starts: the tools are
   * registered by the runtime once a server is started for the agent.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any> }} input
   */
  compile({ definition, agent, tools, options }) {
    const mcp = options?.mcp ?? { mcpStdio: true };
    if (!serversOf(definition, agent, mcp).length) {
      return { notes: tools.map((id) => `The tool ${id} is not offered to ${agent.name}: it is given no MCP server that this harness starts.`) };
    }
    return { surface: Object.fromEntries(tools.map((id) => [id, { from: id }])) };
  },
};
