// The computer-use-policy feature: whether an agent may operate this computer's desktop with the `computer` tool, in
// which coordinates its model answers, which apps it may use without asking or never, and how long a go-ahead lasts
// when the agent is idle. The rules are rules.mjs; the computer family (tools/computer) reads these options in its
// compile and applies the rules in its plugin, so this feature mounts nothing of its own.
import { COORDINATE_SETTINGS, MAX_APP_NAME_CHARS, MAX_APPS } from "./rules.mjs";

const COORDINATE_TEXT = {
  auto: ["By model", "Grid for the model families known to answer on one (Qwen3-VL, Qwen 3.5 and later, Gemma 4, UI-TARS, Gemini), pixels for the others."],
  pixels: ["Pixels", "x and y are pixels of the latest screenshot."],
  grid: ["Grid of 1000", "x and y run from 0 to 1000 across the latest screenshot, whatever its size."],
};

export default {
  id: "computer-use-policy",
  title: "Computer use",
  summary: "Whether agents may see and control this computer's desktop, and what they may do there without asking or never.",
  options: [
    {
      id: "computerUse",
      kind: "toggle",
      perAgent: true,
      label: "Use the computer",
      help: "Whether an agent given the computer tool may see this computer's screen and use its mouse and keyboard while the user watches. Nothing but these rules holds the desktop, so it is off unless turned on. It needs macOS's Accessibility and Screen Recording permissions for the program that runs the engine, and a model that sees images.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      from: {
        deepseek: "experimental Cua Driver computer-use plugins, not in any profile",
        kilo: "no computer use",
        unsloth: "Settings > Computer use (Beta), off until the owner turns it on",
      },
    },
    {
      id: "computerCoordinates",
      kind: "select",
      label: "Coordinates",
      help: "How the model gives a point on the screen.",
      choices: COORDINATE_SETTINGS.map((id) => ({ id, label: COORDINATE_TEXT[id][0], help: COORDINATE_TEXT[id][1] })),
      presets: { littlewhale: "auto", deepseek: "auto", kilo: "auto", unsloth: "auto" },
      from: { unsloth: "computer_use_coordinates (auto, pixels, grid)" },
    },
    {
      id: "computerAllowedApps",
      kind: "list",
      maxItems: MAX_APPS,
      maxLength: MAX_APP_NAME_CHARS,
      label: "Apps allowed without asking",
      help: "Apps the agent may use without the user approving each one in a session. Terminals, password managers, system tools, and this harness's own window ask every time whatever this says, and a blocked app stays blocked.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { unsloth: "computer_use_allowed_apps (always-allowed apps)" },
    },
    {
      id: "computerBlockedApps",
      kind: "list",
      maxItems: MAX_APPS,
      maxLength: MAX_APP_NAME_CHARS,
      label: "Blocked apps",
      help: "Apps the agent never clicks or types in. A name covers every app whose name holds it as whole words: Chrome covers Google Chrome.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { unsloth: "computer_use_blocked_apps" },
    },
    {
      id: "computerGrantIdleMinutes",
      kind: "number",
      min: 1,
      max: 1440,
      advanced: true,
      label: "Go-ahead lasts while idle (minutes)",
      help: "After this many minutes without a computer call, the session's go-ahead and the apps it allowed lapse, and the next call asks again.",
      presets: { littlewhale: 30, deepseek: 30, kilo: 30, unsloth: 30 },
      from: { unsloth: "GRANT_IDLE_S (30 minutes)" },
    },
  ],
  behaviors: [
    { id: "text-only-absent", text: "An agent whose models do not see images is not offered computer, and a note says why.", on: "scripted" },
    { id: "permissions-missing", text: "Without the system's Accessibility or Screen Recording permission, computer is not offered, and a notice says which is missing.", on: "scripted" },
    { id: "first-call-asks", text: "The first call of a session asks the user, listing what it would do, its risks, and the apps it would use.", on: "scripted" },
    { id: "no-approver", text: "When nobody can approve, the first call does nothing and the model reads that computer use needs the user's go-ahead first.", on: "scripted" },
    { id: "declined", text: "A call the user declines does nothing, and the model reads that the user declined it.", on: "scripted" },
    { id: "new-app-asks", text: "After the go-ahead, a click in an app not used before in the session asks again; once approved, that app no longer asks.", on: "scripted" },
    { id: "sensitive-app-asks", text: "Input to a terminal, a password manager, or a system tool asks every time, naming the kind of app.", on: "scripted" },
    { id: "risky-chord-asks", text: "A chord that can close or delete things, such as cmd+q, asks first.", on: "scripted" },
    { id: "blocked-chord", text: "A chord that takes the screen away or ends the session is never sent, and the result names it.", on: "scripted" },
    { id: "at-most-eight", text: "A call with nine actions does nothing and fails with \"at most 8 actions in one call.\"", on: "scripted" },
    { id: "target-moved", text: "When the screen around a point changed after the screenshot the model saw, nothing is done there and the new screen comes back.", on: "scripted" },
    { id: "corner-stops", text: "When the user moves the pointer into a corner of the screen, the call stops, and later calls of the session are refused until the user approves one.", on: "scripted" },
    { id: "security-prompt", text: "With an operating-system security prompt in front, nothing is done and the model is told only the user can answer it.", on: "scripted" },
    { id: "own-window-keys", text: "Keys are never typed while the engine's own client is in front.", on: "scripted" },
    { id: "own-window-click", text: "A click on the engine's own client is refused, so the agent cannot approve itself.", on: "scripted" },
    { id: "typed-in-chunks", text: "Text is typed 40 characters at a time, the window in front checked before each piece.", on: "scripted" },
    { id: "screenshot-sized", text: "A screenshot comes back as a JPEG image whose longest edge is at most 1008 pixels, both edges multiples of 28, with the pointer drawn on it.", on: "scripted" },
    { id: "title-fenced", text: "The window in front is named inside an <untrusted_screen_text> fence, and the fence's name in a window title comes back defanged.", on: "scripted" },
    { id: "nothing-changed", text: "An action after which the screen did not change says so instead of sending the same picture again.", on: "scripted" },
    { id: "grant-expires", text: "After the idle minutes pass without a call, the next call asks again.", on: "scripted" },
    { id: "one-session", text: "While another session holds the desktop, a call fails with \"another conversation is using the computer; try again when it is done.\"", on: "scripted" },
    { id: "full-mode", text: "Under the full permission mode, calls run without asking.", on: "scripted" },
    { id: "ask-mode", text: "Under the ask permission mode, every computer call is asked about once, by the permission rules.", on: "scripted" },
  ],
  /** The options are read by the computer family's compile; the feature mounts nothing. */
  compile() {
    return {};
  },
};
