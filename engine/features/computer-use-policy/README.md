# computer-use-policy

## What it does

Decides whether an agent given the [computer tool](../../tools/computer/README.md) may see and control this Mac's desktop, which coordinates its model answers in, which apps it may use without asking or never, and how long the user's go-ahead lasts while the agent is idle. No sandbox holds a desktop, so the tool checks these rules, and Studio's fixed ones, before every action.

## How to use it

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `computerUse` | toggle, per agent | Whether the agent is offered `computer`; off, it is not, and a note says why | off | off | off | off |
| `computerCoordinates` | select: `auto`, `pixels`, `grid` | How the model gives a point: by model (grid for Qwen3-VL, Qwen 3.5 and later, Gemma 4, UI-TARS but 1.5, Gemini; pixels otherwise), pixels of the screenshot, or 0 to 1000 across it | auto | auto | auto | auto |
| `computerAllowedApps` | list (≤ 100, ≤ 80 characters) | Apps used without the user approving each one in a session; terminals, password managers, system tools, the engine's own client, and blocked apps are dropped from it | [] | [] | [] | [] |
| `computerBlockedApps` | list (≤ 100, ≤ 80 characters) | Apps never clicked or typed in; a name covers apps that hold it as whole words (`Chrome` covers `Google Chrome`) | [] | [] | [] | [] |
| `computerGrantIdleMinutes` | number 1 to 1440, advanced | After this long without a call, a session's go-ahead and the apps it allowed lapse | 30 | 30 | 30 | 30 |

```js
options: { "computer-use-policy": { computerCoordinates: "grid", computerBlockedApps: ["Mail", "Messages"] } },
agentOptions: { operator: { "computer-use-policy": { computerUse: true } } },
```

**What asks.** A session's first call (and its first after the go-ahead lapsed or the user stopped it); input to, or opening of, a terminal, a password manager, a system tool, or the shut-down dialog, every time; a chord that can close or delete things (macOS `cmd+q`, `cmd+backspace` and its shifted forms; Windows and Linux lists kept for their tables); an app the session has not used and the list does not allow; and a window that cannot be told. Under the `ask` permission mode every call asks once, through the permission rules; under `full` none does.

**What is refused, whatever the options.** An action while an operating-system security prompt is in front; keys while the engine's own client is in front, and a click or scroll on it (so the agent cannot approve itself); a chord that takes the screen away or ends the session (macOS `ctrl+cmd+q`, `shift+cmd+q`, `alt+shift+cmd+q`, `alt+cmd+escape`, `alt+shift+cmd+escape`), never sent; a point whose surroundings changed since the screenshot the model saw, answered with the new screen; a blocked app; an unapproved risk or new app, with `Send this action again on its own so the user can be asked.`; and every call after the user moved the pointer into a corner of the screen, until the user approves one (or, under `full`, until `node.command("computer-use", { resume: true })`). While another session holds the desktop, a call fails with `another conversation is using the computer; try again when it is done.`

The texts the model reads are Studio's ([`tools/computer/run.mjs`](../../tools/computer/run.mjs) `TEXTS`), with LittleWhale in place of Unsloth, and LittleWhale's own where the engine differs: a stopped session is told the user may approve its next call or resume computer use, and the approval's reason lists what the call does, why, its risks, and its new apps.

Behaviors: `text-only-absent`, `permissions-missing`, `first-call-asks`, `no-approver`, `declined`, `new-app-asks`, `sensitive-app-asks`, `risky-chord-asks`, `blocked-chord`, `at-most-eight`, `target-moved`, `corner-stops`, `security-prompt`, `own-window-keys`, `own-window-click`, `typed-in-chunks`, `screenshot-sized`, `title-fenced`, `nothing-changed`, `grant-expires`, `one-session`, `full-mode`, `ask-mode`.

## How it works

The feature mounts nothing. The computer family's `compile` reads its options for each agent (`computerOptions`, with the `littlewhale` values when the feature is not mounted), leaves the tool out with a note when `computerUse` is off or no model of the agent sees images (`computerRefusal`), picks the coordinates from the option and the agent's model (`coordinateMode`), and gives the harness's lists and idle time to the family's root plugin. The plugin applies [`rules.mjs`](rules.mjs) (sensitive kinds, the engine's own client, security prompts, blocked apps and chords, risks, new apps, the windows a call would use) before each call and each action, and reads the permission mode from the permission-modes feature's `littlewhalePermissionModes` when it is mounted (`auto` otherwise).

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8): `studio/backend/core/inference/computer_use/policy.py` (the app kinds, browsers, security prompts, blocked and risky chords, the grid models, whole-word blocking, risks, new apps, coordinate mode), its settings `computer_use_enabled`, `computer_use_coordinates`, `computer_use_allowed_apps`, `computer_use_blocked_apps`, and `state/computer_use.py`'s `GRANT_IDLE_S`, which become these options. DeepSeek Harness offers computer use only in experimental plugins outside its profiles, and Kilo Code none, so their presets keep it off; Studio's is off until the owner turns it on.

## Limits

- Computer use has no isolation: what the agent may do is what these checks catch. A window whose app cannot be told asks; an app that names itself like another is taken for it.
- The engine's own client is known by its name (LittleWhale, Little Whale, My Little Whale) or a browser whose title can't be read; a client under another name is not protected from clicks.
- `auto` judges coordinates by the model's id alone: every model reaches the engine through a provider, so an unknown model answers in pixels.
- Approvals for computer calls are never saved by an `always`: the always-allowed list is the option.
