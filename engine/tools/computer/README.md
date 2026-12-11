# computer

## What it does

`computer`: an agent sees this Mac's screen and uses its mouse and keyboard while the user watches. One call takes a screenshot, zooms into part of it, clicks, double- or right-clicks, moves the pointer, drags, scrolls, types, presses keys and shortcuts, waits, or opens an app, and may chain up to eight such actions in `then`. Its result says what was done, shows the screen as it then is (a JPEG image result), and names the window in front inside an `<untrusted_screen_text>` fence. Nothing but the [computer-use-policy](../../features/computer-use-policy/README.md) rules holds the desktop, so they are checked before every action.

## How to use it

Give an agent the tool and a model that sees images, and turn computer use on:

```js
agents: [{ id: "lead", tools: ["computer"], models: [{ providerId: "openrouter", modelId: "qwen/qwen3.5-9b", input: ["text", "image"] }] }],
options: { "computer-use-policy": { computerUse: true, computerAllowedApps: ["TextEdit"] } },
```

and open the node with a client that answers approvals (`client: { approvals: true }`): a session's first call, a new app, a sensitive app, and a risky chord ask the user.

```js
{ action: "click", x: 412, y: 230, then: [{ action: "type", text: "milk", submit: true }] }
```

The arguments are Studio's (`action`, `x`, `y`, `to_x`, `to_y`, `text`, `submit`, `keys`, `direction`, `amount`, `region`, `name`, `seconds`, `display`, `why`, `then`), and the dialects other models learned are read as well: Anthropic's computer tool (`left_click`, `coordinate`, `left_click_drag` with `start_coordinate`, `key` with `text`, `scroll_direction`, `scroll_amount`), OpenAI's (`scroll_x`, `scroll_y`), Qwen's and UI-TARS's (`pixels`, `start_box`, a text ending in a newline), and batches under `actions` or `steps`. `x` and `y` are pixels of the latest screenshot, or run from 0 to 1000 across it; the description the model reads says which ([computerCoordinates](../../features/computer-use-policy/README.md)).

`node.command("computer-use", { resume: true })` lets every session the user stopped by the corner use the computer again (their go-ahead stays withdrawn); `{ revoke: true }` withdraws every session's go-ahead, stops them, and ends running calls between two inputs.

**Needs.** macOS (`needs: { platform: "darwin" }`); a model that sees images (compile leaves the tool out, with a note, for an agent none of whose models declares `image` input, and a step whose model does not see images is not offered it); and the macOS Accessibility and Screen Recording permissions for the program that runs the engine (without them the tool is not registered, and the first step's notice says `The tool computer is not offered: it needs macOS's … permissions for <program>, …`).

**Equivalence classes.** `valid`, `chain`, `zoom`, `keyboard`, `pointer`, `open-app`, `dialect`, `invalid-arguments`, `failure` (an app that does not open), `boundary` (a call the user declines), `limits` (8 actions, 4000 characters), and `live`, all on the stand-in driver; `real-screenshot`, `real-click`, `real-type`, `real-corner`, and `real-permissions` are manual, on this Mac's desktop ([manual-tests.md](../../docs/manual-tests.md#computer-use)).

## How it works

| File | Job |
|---|---|
| [`family.mjs`](family.mjs) | The declaration and `compile`: the root row with the harness's policy options and the driver, the preset row with the coordinates of the agent's model, or the notes |
| [`plugin.mjs`](plugin.mjs) | The root plugin: starts the driver, checks the permissions, keeps the sessions' state, decides whether a call asks and asks through DeepSeek Harness's approval service, runs it, answers `computer-use` and the stand-in's command |
| [`tool.mjs`](tool.mjs) | The preset plugin: registers `computer` with Studio's description and schema, stores the screenshot as an image attachment |
| [`run.mjs`](run.mjs) | One call: the call-level refusals, each action with its checks, the answer's text; whether a call asks and what the approval lists |
| [`actions.mjs`](actions.mjs), [`keys.mjs`](keys.mjs) | The arguments in any dialect as checked actions; key names and chords |
| [`screen.mjs`](screen.mjs), [`picture.mjs`](picture.mjs) | Screenshot size, frames, points, screen comparisons; resizing, the pointer, JPEG (sharp) |
| [`state.mjs`](state.mjs), [`control.mjs`](control.mjs) | Each session's go-ahead, apps, frame, pointer, stop; the lock that lets one session act on the desktop at a time |
| [`driver.mjs`](driver.mjs), [`cua.mjs`](cua.mjs), [`stand-in.mjs`](stand-in.mjs) | The driver interface; the Cua Driver behind it; the test stand-in |
| [`texts.mjs`](texts.mjs) | The description and parameters from the tool library |

**Asking.** Before a call runs, the root plugin decides whether the user approves it. A call the permission rules asked about (the `ask` permission mode, or a rule of the user's) counts as approved. Under the `full` permission mode nothing asks. Otherwise a call asks when the session has no go-ahead, the window in front or one it would use can't be told, it has a risk (a sensitive app used, in front, or opened; a risky chord), or it would use an app neither the session nor `computerAllowedApps` allows (`run.mjs` `needsConfirmation`). The approval goes through DeepSeek Harness's `approval` service with the reason `Use this computer: <what it does>.`, `Why: …`, `Risks: …`, `Apps used for the first time here: …`, described to approval-flow as permission `computer` with the apps as patterns and nothing an `always` saves. Allowed, the call grants the session, takes the desktop from another session, lifts a stop, and lets the apps it uses; declined, it does nothing and the model reads `The user declined to run this tool call.`; when nobody can answer, it runs unapproved, so a session without the go-ahead is refused (`computer use needs the user's go-ahead in this conversation first, …`) and an unapproved risk or app is refused at its action.

**Running.** One session acts at a time: a lock file and a holder file (`computer-control.lock`, `computer-control.json`) in the system's temporary folder under `littlewhale/` (the stand-in's in the engine's `nodes/` folder); a call waits up to 30 seconds for a running one, another session's hold lasts 20 seconds, and a lock left by an ended process is taken over. Each action is checked as Studio checks it (see the [policy's behaviors](../../features/computer-use-policy/README.md)); a point is checked against a fresh screenshot within 80 pixels before the first pointed action; text goes in 40-character pieces; a drag moves through 12 steps; after input the screen is shot when it settles (0.3 s, then up to three more shots 0.3 s apart until less than 0.2% changes). A screenshot is resized so its longest edge is at most 1008 with both edges multiples of 28, the pointer drawn, JPEG quality 80, and saved through DeepSeek Harness's attachment store as an image result, which the media-in-context feature places for the model.

**The driver.** [`driver.mjs`](driver.mjs) is the interface: screenshot a display, the pointer's place, move, click, drag, scroll, a chord, type, the window in front, the window at a point, the windows shown, resolve and open an app, the system's permissions, and a clock. [`cua.mjs`](cua.mjs) implements it with the Cua Driver (`@trycua/cua-driver`, through `runtime/dsh.mjs` from DeepSeek Harness's experimental `computer-use-cua-driver-native` package; see [architecture.md](../../docs/architecture.md#dependencies)) on the main display, in desktop coordinates (`scope: "desktop"`, `target: { kind: "desktop", display_id: "primary" }`), with `check_permissions` read with `prompt: false`, which never raises a system dialog. Pictures use `sharp`, which DeepSeek Harness installs for its attachment store.

**Testing without the desktop.** [`stand-in.mjs`](stand-in.mjs) draws the screens a test describes (a fill and rectangles), answers which windows are where, records every input, and keeps a clock that moves only when a wait asks or the test says. A test selects it with compile's `driver` argument, which no form offers, by mounting the family object of [`e2e/stand-in-family.mjs`](e2e/stand-in-family.mjs); `node.command("computer-stand-in", { scene, cursor, front, advance })` changes it and answers with the calls so far.

**State.** Per node, in memory: each session's go-ahead and when it was last used, the apps it allowed, its coordinates, the last screenshot's frame, the display, where the tool left the pointer, and whether the user stopped it (at most 64 sessions; stopped ones are kept). Nothing is written but the control files.

## What it took from which project

Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8), each file's header naming its source: `studio/backend/core/inference/computer_use/tool.py` (the run, the checks, the texts), `actions.py` and `keys.py` (the dialects, the limits), `screen.py` (sizes, comparisons, settling, zoom), `policy.py` (`needs_confirmation`, `call_asks`), `backends/base.py` (the driver's interface), `backends/macos.py` (open_app's texts), and `state/computer_use.py` (sessions and control). The description and schema are the tool library's copy of Studio's (`tools/vendor/unsloth-studio/computer-use/computer.json`, `prompts/vendor/unsloth-studio/tools/computer.md`), into which the Anthropic-compatible schema of the same tool was merged. The driver is the Cua Driver DeepSeek Harness installs (MIT); DeepSeek Harness's own adapters expose its raw tools, which the engine does not offer.

Studio's own window ("Unsloth") is the engine's client here: LittleWhale's window, or a browser whose title can't be read. Studio's settings page, its owner check, and its routes become the policy's options, compile's notes, and the `computer-use` command; its approval card becomes the engine's approval; its token-aware screenshot sizing (`budget.py`), which asks a local inference engine for image token counts, is not ported.

## Limits

- Only macOS, and only its main display: the Cua Driver addresses `display_id: "primary"`, so `display` other than 1 is refused as a display that does not exist.
- The coordinates are those of the agent's first model that sees images; an agent that switches to a model answering in the other coordinates reads the first model's description.
- The texts name LittleWhale where Studio names Unsloth, and say "conversation" where Studio says "chat".
- Studio drives the desktop with its own per-system code; the Cua Driver may refuse an action Studio's would send (a modified click, a key it does not name), and reports it as a failure the model reads.
- The real driver is tested by hand only ([manual-tests.md](../../docs/manual-tests.md#computer-use)).
