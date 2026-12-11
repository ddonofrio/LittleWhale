# Manual tests

Some equivalence classes need what an unattended test run cannot have: Windows, a Jupyter installation, a browser window to watch, a real screen to move the pointer on, or Unreal Editor running. Their tools declare those classes `manual` ([testing.md](testing.md#tools-that-act-on-the-users-machine)); `npm run test:e2e:coverage` lists them apart and does not count them. This page is how a person runs each of them, from top to bottom: what to install and allow first, then each class with its steps, what you should see, and how to stop at once.

| Part | Classes | Runs on | Needs |
|---|---|---|---|
| [PowerShell](#powershell) | `tool.pwsh:valid`, `tool.pwsh:live` | Windows | PowerShell 7 (`pwsh`) on the PATH |
| [Jupyter notebooks](#jupyter-notebooks) | `tool.notebook_execute:jupyter`, `:limits`, `:live` | macOS, Linux | Jupyter (`jupyter` on the PATH, with `ipykernel`) |
| [A watched browser](#a-watched-browser) | `tool.browser_navigate:watched` | macOS, Linux, Windows | Chrome or Chromium, and a screen |
| [Computer use](#computer-use) | `tool.computer:real-screenshot`, `:real-click`, `:real-type`, `:real-corner`, `:real-permissions` | macOS 13 or later | Accessibility and Screen Recording for the terminal, and an image-capable model |
| [Unreal Editor toolsets](#unreal-editor-toolsets) | `tool.unsloth_game_tools.GameTemplateTools:editor`, `tool.unsloth_level_tools.LevelSaveTools:editor` | where Unreal Editor 5 runs | Unreal Editor 5 with Epic's Unreal MCP plugin, and a project you may change |

## Before you start

Every part needs:

- this repository, with Node as the root `package.json` names it, and DeepSeek Harness built once: `cd vendor/deepseek && pnpm install && pnpm run build:artifacts`;
- an [OpenRouter](https://openrouter.ai) key in the environment variable `OPENROUTER_API_KEY`: each test asks a live model, and costs a few cents at most;
- an empty folder for each part to work in, such as `~/littlewhale-manual/<part>`, which the agents may change freely.

**A program to drive a node.** Save this as `manual.mjs` in a folder of your own, and put the repository's path in its import. It opens a node from a definition file in a folder, sends what you type, prints what the agents do, and asks you to answer each approval.

```js
// node manual.mjs <definition.json> <folder>
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { createEngine } from "/path/to/LittleWhale/engine/index.mjs";

const [definitionFile, folder] = process.argv.slice(2);
const definition = JSON.parse(await readFile(definitionFile, "utf8"));
const engine = await createEngine({ home: join(homedir(), ".littlewhale-manual") });
const node = await engine.open({ definition, environment: { folder }, secrets: { openrouter: process.env.OPENROUTER_API_KEY }, client: { approvals: true } });
const terminal = createInterface({ input: process.stdin, output: process.stdout });
let approval = null;

console.log(`Session ${node.session}. Type a message; ":command <name> <json>" runs a command; ":quit" ends.`);
node.on("notice", (notice) => console.log(`[${notice.level}] ${notice.text}`));
node.on("feature", (event) => console.log(`[${event.name}] ${JSON.stringify(event.data)}`));
node.on("session", ({ event }) => {
  if (event.type === "tool/call") console.log(`> ${event.data.name} ${event.data.arguments}`);
  if (event.type === "tool/result") console.log(`< ${(event.data.message?.content ?? []).map((part) => part.text ?? `[${part.type}]`).join(" ").slice(0, 400)}`);
});
node.on("interaction", (request) => {
  approval = request;
  console.log(`Approval: ${request.tool}: ${request.reason ?? ""}\nAnswer with one of: ${request.choices.join(", ")}`);
});
node.on("interaction-closed", ({ id }) => { if (approval?.id === id) approval = null; });
// Ctrl+C stops every agent at once; a second Ctrl+C closes the node and ends the program.
let interrupted = false;
terminal.on("SIGINT", async () => {
  if (interrupted) { await node.close(); await engine.close(); process.exit(0); }
  interrupted = true;
  console.log("Interrupted. Ctrl+C again to quit.");
  await node.interrupt().catch(() => {});
});

for await (const line of terminal) {
  const text = line.trim();
  interrupted = false;
  if (!text) continue;
  if (text === ":quit") break;
  try {
    if (approval) node.answer(approval.id, { choice: text });
    else if (text.startsWith(":command ")) {
      const [, name, params] = /^:command (\S+)\s*(.*)$/.exec(text);
      console.log(JSON.stringify(await node.command(name, params ? JSON.parse(params) : {})));
    } else node.send({ text }).then((answer) => console.log(`\n${answer.text}\n(${answer.reason})\n`));
  } catch (error) {
    console.log(`${error.code ?? "Error"}: ${error.message}`);
  }
}
await node.close();
await engine.close();
process.exit(0);
```

**Definitions.** Each part gives a definition to save as a JSON file. They share one shape: an OpenRouter provider, one agent, and one swarm. Below, each part gives only its agent's `models` and `tools` and its `options`; put them into this one:

```json
{
  "version": 1,
  "name": "Manual test",
  "providers": [{ "id": "openrouter", "kind": "openrouter", "api": "openai", "baseURL": "https://openrouter.ai/api/v1" }],
  "agents": [{
    "id": "lead",
    "name": "Lead",
    "prompt": "You are a careful assistant. Use your tools to do what you are asked, then say what you did.",
    "models": [{ "providerId": "openrouter", "modelId": "qwen/qwen4-35b-a3b" }],
    "tools": []
  }],
  "swarms": [{ "id": "main", "agents": [{ "agentId": "lead", "startOnLaunch": true }] }],
  "options": {}
}
```

**How to stop at once**, in every part: press Ctrl+C in the terminal running `manual.mjs`. The first press interrupts every agent (`node.interrupt()`): the running tool call is stopped and no other starts. The second closes the node, which ends its runtime process and everything it started, and ends the program. Each part says what else stops it.

## PowerShell

Classes `tool.pwsh:valid` and `tool.pwsh:live` ([tools/shell](../tools/shell/README.md)). On Windows, the shell family offers `pwsh` instead of `bash`; an unattended run of the suite is on macOS or Linux, where it tests only that `pwsh` is not offered.

**Install.** Windows 10 or later, with PowerShell 7 installed so that `pwsh` runs in a new terminal (`winget install Microsoft.PowerShell`). Run `manual.mjs` from a PowerShell terminal.

**Definition.** `"tools": ["pwsh", "read"]`, no options.

1. **`valid`.** Make the folder hold `numbers.txt` with the lines `1` to `7`. Open the node. No notice says `The tool pwsh is not offered`. Ask: "Run this exact PowerShell command with your pwsh tool and tell me what it printed: `(Get-Content numbers.txt).Count; (Get-Location).Path`". The output shows the call `> pwsh {"command":…}` and a result with `7` and then the environment folder's full path: commands run in the environment.
2. **`live`.** Close the node, open it again, and ask in plain words: "How many lines does numbers.txt have? Use the shell." The model calls `pwsh` on its own (a `> pwsh` line) and answers 7. A model that answers without calling the tool fails the class; try at most three times, as the live tests do.

**To stop at once:** Ctrl+C, as above. A command running in the background ends with the node.

## Jupyter notebooks

Classes `tool.notebook_execute:jupyter`, `:limits`, and `:live` ([tools/notebooks](../tools/notebooks/README.md)). The unattended tests use a stand-in for Jupyter's kernel; these run the real one.

**Install.** Python 3 and Jupyter: `pip install jupyter`, so that `jupyter` is on the PATH and its Python has `ipykernel`. Check with `jupyter --version`.

**Definition.** `"tools": ["notebook_read", "notebook_edit", "notebook_execute"]`. For `limits`, also `"options": { "tool-call-timeout": { "toolTimeout": 600 } }`.

1. **`jupyter`.** Open the node: no notice says `The tool notebook_execute is not offered`. Ask: "Create the notebook test.ipynb with three code cells: `import sys; print(sys.version)`, then `x = 6 * 7`, then `x`. Run the three cells in order, and tell me what each printed." The first run's result shows Python's version, the second has no output, the third `{ mime: "text/plain", text: "42" }`. Open `test.ipynb` in a text editor: the cells hold execution counts 1, 2, 3 and their outputs.
2. Ask: "Add a code cell `from IPython.display import display, HTML; display(HTML('<b>hi</b>'))` and run it." Its result has a `text/html` output.
3. **`limits`.** With `toolTimeout` at 600, ask: "Add a code cell `import time; time.sleep(600)` and run it." After 9 minutes the result is `Error: timeout: the cell ran longer than 9 minutes and was stopped; …`. Then ask: "Run a cell that prints x." The result is a `NameError`: the next run started a new kernel.
4. **`live`.** Close the node, open it again on the same folder, and ask in plain words: "What does the first code cell of test.ipynb print? Run it to find out." The model calls `notebook_execute` on its own and answers with Python's version. Try at most three times.

**To stop at once:** Ctrl+C. The running cell's kernel is ended with the call, and the next run starts another.

## A watched browser

Class `tool.browser_navigate:watched` ([tools/browser](../tools/browser/README.md)). With the browser-agent-policy feature's `browserAgent` at `visible`, the engine drives its own Chrome or Chromium in a window a person can watch, and draws the agent's pointer in it.

**Install.** Chrome or Chromium in its usual place (on macOS, `/Applications`), or `google-chrome` or `chromium` on the PATH; and a screen. The browser is the engine's own, with a fresh profile: none of your tabs, cookies, or sign-ins.

**Definition.** `"tools": ["browser_navigate", "browser_snapshot", "browser_click"]`, and `"options": { "browser-agent-policy": { "browserAgent": "visible" } }`.

1. Open the node: no notice says the browser tools are not offered.
2. Ask: "Open https://example.com, then click the link on that page." If an approval comes, answer `once`. A browser window opens on example.com. Before the page changes, the agent's pointer, drawn in the page, moves to the page's only link; then the window shows the link's target, and the agent says where it is.

**To stop at once:** Ctrl+C. Closing the node closes the window; stopping the agent leaves the window until the node closes.

## Computer use

Classes `tool.computer:real-screenshot`, `:real-click`, `:real-type`, `:real-corner`, and `:real-permissions` ([tools/computer](../tools/computer/README.md)). They run the `computer` tool on this Mac's own desktop through the Cua Driver, so the agent moves your pointer and types: close what you would not want touched, and keep your hand near the mouse.

**To stop it at once**, move the pointer into any corner of the screen: the running call stops before its next input, the session is stopped, and every later call is refused until you approve one. Ctrl+C in the terminal, closing the node, or stopping the agent also ends the call between two inputs.

**Install.** macOS 13 or later on Apple silicon or Intel. An image-capable model: in the definition, the model is `{ "providerId": "openrouter", "modelId": "qwen/qwen3.5-9b", "input": ["text", "image"] }`. Run `manual.mjs` from a terminal app you can grant permissions to (Terminal, iTerm).

**Definition.** That model, `"tools": ["computer"]`, and `"options": { "computer-use-policy": { "computerUse": true } }`. `manual.mjs` answers approvals: answer each by hand.

1. **`real-permissions`.** Run the node from a terminal that has neither Accessibility nor Screen Recording in System Settings > Privacy & Security. The node opens; the first turn's events hold the notice `The tool computer is not offered: it needs macOS's Accessibility and Screen Recording permissions for <the path of node>, …`, and the model's request offers no `computer` tool. Nothing on the screen moves, and no permission dialog appears. Grant both permissions to that terminal (or to the program named in the notice), quit and reopen the terminal, and open the node again: no notice, and `computer` is offered.
2. **`real-screenshot`.** Ask: "Take a screenshot and tell me which app is in front." One approval comes, `Use this computer: Looking at the screen.`; answer `once`. The result says `Screenshot attached: WxH pixels` with the longest edge at most 1008, and `In front: <untrusted_screen_text>…</untrusted_screen_text>` names the app you had in front. The image in the session log shows your screen, with a black arrow where your pointer is.
3. **`real-click`.** Open TextEdit with a new empty document beside the terminal. Ask: "Click in the TextEdit document." An approval lists `Apps used for the first time here: TextEdit.`; answer `once`. The pointer moves to the document and clicks it; the result says `Done: Click at (x, y).` and shows the screen again. Ask it to click the same place again: no approval this time. Ask it to click a button of the window you watch the run from (the LittleWhale window, or a browser showing it): the result says `that point is on LittleWhale's own window, which this tool does not control.` and nothing is clicked.
4. **`real-type`.** With TextEdit in front, ask: "Type a sentence of about 100 characters, then press cmd+a." The text appears in pieces as it is typed, the whole of it is selected, and the result lists `Type "…"; Press cmd+a`. Ask it to press shift+cmd+q: the result says `shift+cmd+q takes the screen away or ends the session, so it is never sent.` and you stay logged in. Ask it to press cmd+q: an approval names `cmd+q can close or delete things`; answer `reject`, and TextEdit stays open.
5. **`real-corner`.** Ask: "Type the numbers from 1 to 300, separated by spaces." Approve it; while it types, move the pointer into the top-left corner of the screen. Typing stops within one piece of 40 characters, and the result says `the user moved the pointer into a corner of the screen to take back control, so computer use has stopped.` Ask it to take a screenshot: an approval comes again; approve it and the screenshot is taken. Then type `:command permission-mode {"session":"<the session manual.mjs printed>","mode":"full"}` and do the same: the call after the corner is refused with `the user stopped computer use in this conversation`, until `:command computer-use {"resume":true}`.

## Unreal Editor toolsets

Classes `tool.unsloth_game_tools.GameTemplateTools:editor` and `tool.unsloth_level_tools.LevelSaveTools:editor` ([tools/unreal](../tools/unreal/README.md)). They run Unsloth Studio's two toolsets inside a real Unreal Editor.

**Install.** Unreal Editor 5 with Epic's Unreal MCP plugin, and a project you may change; a fresh project from the Blank template is best.

**Definition.** `"tools": ["unsloth_game_tools.GameTemplateTools", "unsloth_level_tools.LevelSaveTools"]` and `"mcpServers": ["unreal"]` in the agent; at the top level, `"mcpServers": [{ "name": "unreal", "transport": "http", "url": "<the address>" }]`; and `"options": { "mcp": { "mcpApproval": "never" } }`, or answer each approval by hand.

1. In Unreal Editor, open the project, enable Epic's Unreal MCP plugin (Edit > Plugins), and note the address its MCP server listens on. Close the editor.
2. Run `node engine/tools/unreal/install.mjs <project folder>`. It prints three files under `<project>/Content/Python`: `unsloth_level_tools.py`, `unsloth_game_tools.py`, and `init_unreal.py`. Run it again: it prints the same files, and `init_unreal.py` still holds each `# Unsloth … tools (installed by Unsloth Studio)` block once.
3. Start the editor on the project. The Output Log shows `Unsloth: registered unsloth_level_tools.LevelSaveTools` and `Unsloth: registered unsloth_game_tools.GameTemplateTools`, and no `not loaded` warning.
4. Open the node. It opens without a note about Unreal.
5. Ask: "Save the open level as /Game/Maps/Harbor." The agent calls `mcp__unreal__call_tool` with `unsloth_level_tools.LevelSaveTools` and `save_current_level_as`; the editor's title and Content Browser show the level `Harbor` under `/Game/Maps`. Ask "Save the level" next: `save_current_level` answers `/Game/Maps/Harbor`.
6. Ask: "Add Epic's vehicle template and make the level drivable." The agent calls `add_game_template` (`vehicleadv`), `set_level_game_mode` with the game mode it returned, `place_player_start`, saves, starts Play In Editor, and calls `get_play_state`, which reports `"playing": true` and a vehicle pawn. The Content Browser shows `/Game/VehicleTemplate`, and the World Settings show the vehicle game mode.
7. Ask the agent to call `unsloth_level_tools.LevelSaveTools.save_current_level` as one tool name, with no toolset: the call runs, as in step 5.
8. Disable the Unreal MCP plugin and restart the editor: the Output Log shows `Unsloth level tools not loaded (enable the Unreal MCP plugin)` and the same for the game tools, and the editor starts normally.

**To stop at once:** Ctrl+C stops the agent; a call the editor already received runs to its end there. Stop Play In Editor with the editor's Stop button (or Esc in the game window).
