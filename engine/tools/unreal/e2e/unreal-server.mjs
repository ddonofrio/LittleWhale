// A stand-in for the MCP server of Epic's Unreal MCP plugin, for the unreal family's end-to-end tests, so they run
// without Unreal Editor. Like Epic's, it offers three tools: `list_toolsets`, `describe_toolset`, and `call_tool`,
// which runs a toolset's tool; and it answers with the error texts Unsloth Studio's adapter reads. Its toolsets are
// Studio's two, played in JavaScript after their Python (python/), and `EditorTools`, a small toolset with an optional
// parameter, as Epic's own toolsets have. Every `call_tool` it receives is recorded. Built on the MCP SDK DeepSeek
// Harness's client uses (through runtime/dsh.mjs), served over Streamable HTTP inside the test's own process.
import { createServer } from "node:http";
import { importDshDependency } from "../../../runtime/dsh.mjs";

/** The package whose dependencies the stand-in borrows: DeepSeek Harness's MCP client. */
const CLIENT = "mcp/mcp-client";

const num = { type: "number" };
const str = { type: "string" };

/** A tool's input schema, as Epic's registry builds it from a Python signature. */
const schema = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required });

/**
 * The toolsets: each tool's schema and what it does, against the state of one editor.
 * @param {{ level: string, saved: Set<string>, gameMode: string | null, playing: boolean }} editor
 */
function toolsets(editor) {
  const fail = (message) => {
    throw new Error(message);
  };
  return {
    "unsloth_level_tools.LevelSaveTools": {
      description: "Saves the level open in the editor, including a never-saved (Untitled, /Temp/...) level, and every other unsaved asset.",
      tools: {
        get_current_level_path: { schema: schema({}), run: () => editor.level },
        save_current_level_as: {
          schema: schema({ level_path: str }),
          run: ({ level_path }) => {
            const path = level_path.trim().replace(/\/+$/, "");
            if (!path.startsWith("/Game/")) fail(`'${path}': level_path must start with /Game/`);
            if (path !== editor.level && editor.saved.has(path)) fail(`'${path}' already exists; pick a new path or use save_current_level`);
            editor.level = path;
            editor.saved.add(path);
            return path;
          },
        },
        save_current_level: {
          schema: schema({}),
          run: () => (editor.level.startsWith("/Temp/") ? fail("This level has never been saved; call save_current_level_as first") : editor.level),
        },
      },
    },
    "unsloth_game_tools.GameTemplateTools": {
      description: "Starts a playable game from Epic's own Blueprint templates.",
      tools: {
        list_game_templates: { schema: schema({}), run: () => JSON.stringify(TEMPLATES) },
        add_game_template: {
          schema: schema({ template: str }),
          run: ({ template }) => {
            const key = template.trim().toLowerCase().replace(/[_ -]/g, "");
            const found = TEMPLATES[key] ?? fail(`Unknown template '${template}'; one of [${Object.keys(TEMPLATES).map((name) => `'${name}'`).join(", ")}]`);
            return JSON.stringify({ game_mode: found.game_mode, example_level: found.example_level, files_copied: 42, content_folders: ["/Game/VehicleTemplate"], plugins_enabled: [], plugins_not_running: [], restart_required: false });
          },
        },
        set_level_game_mode: {
          schema: schema({ game_mode_class: str }),
          run: ({ game_mode_class }) => {
            if (!Object.values(TEMPLATES).some((item) => item.game_mode === game_mode_class.trim())) fail(`'${game_mode_class}' is not a loadable class; call add_game_template first`);
            editor.gameMode = game_mode_class.trim();
            return editor.gameMode;
          },
        },
        place_player_start: { schema: schema({ x: num, y: num, yaw: num }), run: ({ x, y }) => JSON.stringify({ location: { x, y, z: 120 }, ground: "Floor", replaced: 1 }) },
        get_play_state: { schema: schema({}), run: () => JSON.stringify(editor.playing ? { playing: true, game_mode: editor.gameMode } : { playing: false }) },
        set_vehicle_input: {
          schema: schema({ throttle: num, steering: num, brake: num }),
          run: () => (editor.playing ? "/Game/Map.Vehicle.VehicleMovement" : fail("No possessed pawn: start Play In Editor first and check get_play_state")),
        },
      },
    },
    EditorTools: {
      description: "Spawns actors in the open level.",
      tools: {
        spawn_actor: {
          schema: schema({ actor_class: str, rotation: { type: "object" }, label: { type: "string", default: "Actor" } }, ["actor_class"]),
          run: ({ actor_class, rotation, label }) => JSON.stringify({ spawned: actor_class, rotation, label }),
        },
      },
    },
  };
}

/** The templates the stand-in's engine ships. */
export const TEMPLATES = {
  thirdperson: { game_mode: "/Game/ThirdPerson/Blueprints/BP_ThirdPersonGameMode.BP_ThirdPersonGameMode_C", example_level: "/Game/ThirdPerson/Lvl_ThirdPerson", plugins: [] },
  vehicleadv: { game_mode: "/Game/VehicleTemplate/Blueprints/BP_VehicleAdvGameMode.BP_VehicleAdvGameMode_C", example_level: "/Game/VehicleTemplate/Maps/VehicleExampleMap", plugins: ["ChaosVehiclesPlugin"] },
};

/**
 * Start the stand-in on the loopback interface.
 * @returns {Promise<{ url: string, calls: object[], editor: object, close: () => Promise<void> }>}  `calls`: the
 *   arguments of each `call_tool` received, in order; `editor`: the editor's state
 */
export async function startUnrealServer() {
  const [{ McpServer, createMcpHandler }, { toNodeHandler }, { z }] = await Promise.all([
    importDshDependency(CLIENT, "@modelcontextprotocol/server"),
    importDshDependency(CLIENT, "@modelcontextprotocol/node"),
    importDshDependency(CLIENT, "zod"),
  ]);
  const calls = [];
  const editor = { level: "/Temp/Untitled_1", saved: new Set(), gameMode: null, playing: false };
  const sets = toolsets(editor);
  const text = (value, isError = false) => ({ content: [{ type: "text", text: value }], ...(isError ? { isError: true } : {}) });
  const build = () => {
    const server = new McpServer({ name: "unreal-mcp-stand-in", version: "1.0.0" }, { capabilities: { tools: {} } });
    server.registerTool("list_toolsets", { description: "List the toolsets this editor offers.", inputSchema: z.object({}) }, async () =>
      text(`Toolsets:\n${Object.entries(sets).map(([name, set]) => `- ${name}: ${set.description}`).join("\n")}`),
    );
    server.registerTool("describe_toolset", { description: "Describe a toolset's tools and their input schemas.", inputSchema: z.object({ toolset_name: z.string() }) }, async ({ toolset_name }) => {
      const set = sets[toolset_name];
      if (!set) return text(`Toolset '${toolset_name}' not found`, true);
      return text(JSON.stringify({ tools: Object.entries(set.tools).map(([name, tool]) => ({ name: `${toolset_name}.${name}`, inputSchema: tool.schema })) }));
    });
    server.registerTool(
      "call_tool",
      {
        description: "Call a tool of a toolset with its arguments.",
        inputSchema: z.object({ toolset_name: z.string(), tool_name: z.string(), arguments: z.record(z.string(), z.any()).optional() }),
      },
      async (args) => {
        calls.push(structuredClone(args));
        const set = sets[args.toolset_name];
        if (!set) return text(`Toolset '${args.toolset_name}' not found`, true);
        const tool = set.tools[args.tool_name];
        if (!tool) return text(`Unknown tool ${args.tool_name}`, true);
        const given = args.arguments ?? {};
        for (const name of Object.keys(tool.schema.properties)) {
          if (Object.hasOwn(given, name)) continue;
          return text(tool.schema.required.includes(name) ? `input param "${name}" is required by the function input schema Json, but is missing` : `input param "${name}" needs a default value`, true);
        }
        try {
          return text(String(tool.run(given)));
        } catch (error) {
          return text(error.message, true);
        }
      },
    );
    return server;
  };
  const handler = createMcpHandler(build);
  const handle = toNodeHandler(handler);
  const server = createServer((request, response) => {
    handle(request, response).catch((error) => response.writeHead(500).end(String(error)));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/mcp`,
    calls,
    editor,
    async close() {
      await handler.close?.();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
