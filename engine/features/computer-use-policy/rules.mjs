// The computer-use policy as plain functions: which apps, windows, and key chords the `computer` tool refuses, asks
// about first, or treats as the engine's own client; which coordinates a model answers in; and an agent's options.
// No sandbox holds the desktop, so these are the whole of what keeps it safe. It runs nothing and keeps no state:
// the computer family (tools/computer) reads the options in its compile and applies these rules in its plugin.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8),
// studio/backend/core/inference/computer_use/policy.py. What Studio calls Unsloth's own window is the engine's own
// client here: LittleWhale's window, or a browser whose title cannot be read.

/** Where an option is left out, and where the feature is not mounted: the `littlewhale` values. */
export const DEFAULT_OPTIONS = {
  computerUse: false,
  computerCoordinates: "auto",
  computerAllowedApps: [],
  computerBlockedApps: [],
  computerGrantIdleMinutes: 30,
};

/** The choices of `computerCoordinates` (policy.py `COORDINATE_SETTINGS`). */
export const COORDINATE_SETTINGS = ["auto", "pixels", "grid"];

/** At most this many apps in each list, each name at most this long (policy.py `MAX_ALLOWED_APPS`, `_MAX_APP_NAME_CHARS`). */
export const MAX_APPS = 100;
export const MAX_APP_NAME_CHARS = 80;

/** Families named here answer on a 0-1000 grid whatever the picture's size (policy.py `_GRID_MODEL_RE`). */
export const GRID_MODEL = /qwen[-_ ]?3(?:\.\d+)?[-_ ]?vl|qwen3vl|qwen[-_ ]?3\.[5-9](?!\d)|gemma[-_ ]?4(?!\d)|ui[-_ ]?tars(?![-_ ]?1\.5)|gemini/i;

/** App names that make an app a terminal (policy.py `_TERMINALS`). */
const TERMINALS = [
  "terminal", "iterm", "warp", "kitty", "alacritty", "wezterm", "ghostty", "konsole", "xterm", "tilix", "terminator",
  "powershell", "pwsh", "conhost", "mintty", "tabby", "command prompt", "git bash",
];
/** A password manager (policy.py `_SECRETS`). */
const SECRETS = ["1password", "bitwarden", "keepass", "keychain", "lastpass", "dashlane", "enpass", "passwords", "seahorse", "kwallet", "authenticator", "credential"];
/** A system tool (policy.py `_SYSTEM`). */
const SYSTEM = [
  "system settings", "system preferences", "systempreferences", "systemsettings", "regedit", "control panel", "taskmgr",
  "task manager", "gnome-control-center", "disk utility", "diskutility", "script editor", "scripteditor", "automator",
  "activity monitor", "activitymonitor", "installer",
];
/** The operating system's security prompts, which only the user answers (policy.py `_PROTECTED`). */
const PROTECTED = [
  "securityagent", "coreservicesuiagent", "usernotificationcenter", "loginwindow", "authorizationhost", "polkit", "pinentry",
  "askpass", "gcr-prompter", "kdesu", "consent", "credentialuibroker",
];
/** Cinnamon's shut-down, restart and log-out dialog is "Cinnamon-session-quit.py" (policy.py `_SESSION_DIALOGS`). */
const SESSION_DIALOGS = ["session-quit"];
/** Whole names (policy.py `_EXACT`). */
const EXACT = { cmd: "a terminal", wt: "a terminal", hyper: "a terminal", mmc: "a system tool" };

/** Whole names, since "arc" or "edge" inside another app's name is not a browser (policy.py `_BROWSERS`). */
const BROWSERS = new Set([
  "google chrome", "chrome", "chromium", "firefox", "safari", "microsoft edge", "msedge", "brave browser", "brave", "opera",
  "vivaldi", "arc", "zen", "orion", "librewolf", "waterfox", "duckduckgo", "tor browser", "com.google.chrome",
  "org.mozilla.firefox", "com.apple.safari", "com.microsoft.edgemac", "com.brave.browser", "company.thebrowser.browser",
  "com.operasoftware.opera", "com.vivaldi.vivaldi",
]);

/**
 * The engine's own client in a window title, as Studio's `_OWN_TITLE_RE` finds Unsloth: the name alone, or set off by
 * a dash or a bar. LittleWhale's Web window is "My Little Whale"; the app may be called LittleWhale or Little Whale.
 */
const OWN_TITLE = /(?:^|[-–—|] )(?:My )?Little ?Whale(?: [-–—|]|$)/;
/** App names that are the engine's own client, compared without case. */
const OWN_APPS = ["littlewhale", "little whale", "my little whale"];
/** Bundle ids of the engine's own client. */
const OWN_APP_IDS = ["com.littlewhale.app"];

/** Nothing a task needs, and each takes the screen away from the user (policy.py `_BLOCKED`). */
const BLOCKED = {
  darwin: new Set(["ctrl+cmd+q", "shift+cmd+q", "alt+shift+cmd+q", "alt+cmd+escape", "alt+shift+cmd+escape"]),
  win32: new Set(["cmd+l", "ctrl+alt+delete"]),
  linux: new Set([
    "cmd+l", "ctrl+alt+delete", "ctrl+alt+l",
    // Cinnamon's shut-down dialog and restart.
    "ctrl+alt+end", "ctrl+alt+escape",
    // KDE Plasma up to 5.21: log out, shut down and reboot without confirmation.
    "ctrl+alt+shift+delete", "ctrl+alt+shift+pagedown", "ctrl+alt+shift+pageup",
  ]),
};
/** The X server's own kill and text-console switch: they fire with Super held too (policy.py `_XKB_ACTIONS`). */
const XKB_ACTIONS = new Set(["ctrl+alt+backspace", ...Array.from({ length: 12 }, (_, n) => `ctrl+alt+f${n + 1}`)]);
/** Chords that can close or delete things, and so ask first (policy.py `_RISKY`). */
const RISKY = {
  darwin: new Set(["cmd+q", "cmd+backspace", "shift+cmd+backspace", "alt+shift+cmd+backspace", "alt+cmd+backspace"]),
  win32: new Set(["alt+f4", "shift+delete", "ctrl+shift+delete", "ctrl+shift+escape", "cmd+r", "cmd+x"]),
  linux: new Set(["alt+f4", "shift+delete", "ctrl+shift+delete", "ctrl+alt+t", "alt+f2"]),
};

/** Actions that send input (actions.py `INPUT_OPS`). */
export const INPUT_OPS = new Set(["click", "move", "drag", "scroll", "type", "key"]);

/** Said when no window can be told for some input (policy.py `UNIDENTIFIED`). */
export const UNIDENTIFIED = "the app that would get this input can't be identified";

/**
 * The platform's key in the chord tables: `linux` for any Linux.
 * @param {string} platform  `process.platform`
 * @returns {string}
 */
export function platformKey(platform) {
  return platform.startsWith("linux") ? "linux" : platform;
}

/** Text with its runs of white space made one space, trimmed: Python's `" ".join(text.split())`. */
export function oneSpaced(text) {
  return String(text).split(/\s+/).filter(Boolean).join(" ");
}

/** Python's `casefold`, near enough for app names. */
const fold = (text) => String(text ?? "").toLowerCase();

/**
 * A list of app names as the policy keeps it: spaced once, at most 80 characters, each once without case, at most
 * 100 (policy.py `_app_names`).
 * @param {unknown} value
 * @returns {string[]}
 */
export function appNames(value) {
  const names = new Map();
  for (const item of Array.isArray(value) ? value : []) {
    const name = typeof item === "string" ? oneSpaced(item) : "";
    if (name && name.length <= MAX_APP_NAME_CHARS && !names.has(fold(name))) names.set(fold(name), name);
  }
  return [...names.values()].slice(0, MAX_APPS);
}

/** A window as the rules read it. */
const windowOf = (window) => ({ app: window?.app ?? "", appId: window?.appId ?? "", title: window?.title ?? "" });

/**
 * Which kind of sensitive app a window is, or null: a terminal, a password manager, a system tool, or the shut-down
 * dialog (policy.py `_sensitive_kind`).
 * @param {{ app?: string, appId?: string }} window
 * @returns {string | null}
 */
export function sensitiveKind(window) {
  const { app, appId } = windowOf(window);
  const names = [fold(app), fold(appId)];
  const stems = new Set(names.map((name) => (name.endsWith(".exe") ? name.slice(0, name.lastIndexOf(".")) : name)));
  for (const stem of stems) if (Object.hasOwn(EXACT, stem)) return EXACT[stem];
  for (const [words, kind] of [[TERMINALS, "a terminal"], [SECRETS, "a password manager"], [SYSTEM, "a system tool"], [SESSION_DIALOGS, "the shut-down and log-out dialog"]]) {
    if (words.some((word) => names.some((name) => name && name.includes(word)))) return kind;
  }
  return null;
}

/**
 * Whether a window is the engine's own client. A browser whose title can't be read counts too, since macOS hides
 * titles from an app without the permission (policy.py `is_own_window`).
 * @param {{ app?: string, appId?: string, title?: string }} window
 * @returns {boolean}
 */
export function isOwnWindow(window) {
  const { app, appId, title } = windowOf(window);
  const names = [fold(app), fold(appId)];
  const stems = names.map((name) => (name.endsWith(".exe") ? name.slice(0, -4) : name));
  if (OWN_APP_IDS.includes(names[1]) || stems.some((stem) => OWN_APPS.includes(stem))) return true;
  if (!title) return stems.some((stem) => BROWSERS.has(stem)) || names[0].endsWith(" browser");
  return OWN_TITLE.test(title);
}

/**
 * Whether a window is an operating-system security prompt (policy.py `is_security_prompt`).
 * @param {{ app?: string, appId?: string }} window
 * @returns {boolean}
 */
export function isSecurityPrompt(window) {
  const { app, appId } = windowOf(window);
  return [fold(app), fold(appId)].some((name) => name && PROTECTED.some((word) => name.includes(word)));
}

/** A string as a regular expression's literal text. */
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether an app is blocked: whole words, so "Chrome" covers "Google Chrome", since a miss is worse than one too many
 * (policy.py `is_blocked`).
 * @param {string} name
 * @param {string[]} blocked  the blocked apps
 * @returns {boolean}
 */
export function isBlocked(name, blocked) {
  const folded = fold(name);
  if (!folded) return false;
  return blocked.some((app) => new RegExp(`(?<![\\p{L}\\p{N}_])${escaped(fold(app))}(?![\\p{L}\\p{N}_])`, "u").test(folded));
}

/**
 * The blocked app a window belongs to, or null (policy.py `blocked_window`).
 * @param {{ app?: string, appId?: string }} window
 * @param {string[]} blocked
 * @returns {string | null}
 */
export function blockedWindow(window, blocked) {
  const { app, appId } = windowOf(window);
  for (const name of [app, appId]) if (isBlocked(name, blocked)) return app || name;
  return null;
}

/**
 * Whether an app may be used without asking: this session allowed it, or the always-allowed list names it (policy.py
 * `app_allowed`).
 * @param {string} name
 * @param {Set<string>} sessionApps  folded names
 * @param {string[]} allowed  the always-allowed apps
 * @returns {boolean}
 */
export function appAllowed(name, sessionApps, allowed) {
  const folded = fold(name);
  return sessionApps.has(folded) || allowed.some((app) => fold(app) === folded);
}

/**
 * Whether an app asks every time, whatever was allowed: a sensitive kind (policy.py `asks_every_time`).
 * @param {string} name
 * @param {string} [appId]
 * @returns {boolean}
 */
export function asksEveryTime(name, appId = "") {
  return sensitiveKind({ app: name, appId }) !== null;
}

/**
 * A chord as text: its modifiers, then its key, joined with `+` (keys.py `chord_text`).
 * @param {[string[], string | null]} chord
 * @returns {string}
 */
export function chordText([mods, key]) {
  return [...mods, ...(key ? [key] : [])].join("+");
}

/**
 * Whether a chord is never sent: it takes the screen away or ends the session (policy.py `blocked_chord`).
 * @param {[string[], string | null]} chord
 * @param {string} platform
 * @returns {boolean}
 */
export function blockedChord(chord, platform) {
  const key = platformKey(platform);
  if (BLOCKED[key]?.has(chordText(chord))) return true;
  const [mods, last] = chord;
  return key === "linux" && XKB_ACTIONS.has(chordText([mods.filter((mod) => mod !== "cmd"), last]));
}

/**
 * Why actions ask first, for the approval: a sensitive app they use or that is in front, a chord that can close or
 * delete things, a sensitive app they open. Looking never does (policy.py `risks`).
 * @param {object[]} actions  parsed actions
 * @param {{ app?: string, appId?: string }} front
 * @param {{ app?: string, appId?: string }[]} used  the windows they would use
 * @param {string} platform
 * @returns {string[]}
 */
export function risks(actions, front, used, platform) {
  const found = [];
  for (const window of used) {
    const kind = sensitiveKind(window);
    if (kind) found.push(`${window.app} is ${kind}`);
  }
  const inputs = actions.filter((action) => INPUT_OPS.has(action.op) && action.op !== "move");
  const kind = sensitiveKind(front);
  if (inputs.length && kind) found.push(`${front.app || "The app in front"} is ${kind}`);
  const risky = RISKY[platformKey(platform)] ?? new Set();
  for (const action of actions) {
    if (action.op === "key") {
      for (const chord of action.chords) if (risky.has(chordText(chord))) found.push(`${chordText(chord)} can close or delete things`);
    } else if (action.op === "open_app") {
      const opened = sensitiveKind({ app: action.name });
      if (opened) found.push(`${action.name} is ${opened}`);
    }
  }
  return [...new Set(found)];
}

/**
 * The windows a call's clicks and keys would land in, in order, with repeats (policy.py `_targets`). The lookups are
 * the driver's, and may fail: a failed lookup gives no window.
 * @param {object[]} actions
 * @param {{ front: object, windowAt: (action: object, prefix?: string) => Promise<object | null>, underPointer: () => Promise<object | null>, resolveApp: (name: string) => Promise<string> }} look
 * @returns {Promise<{ app: string, appId?: string }[]>}
 */
export async function targets(actions, look) {
  let current = look.front;
  const used = [];
  for (const action of actions) {
    if (action.op === "open_app") {
      current = { app: await look.resolveApp(action.name) };
      used.push(current);
    } else if (action.op === "click" || action.op === "drag") {
      current = (await look.windowAt(action)) ?? current;
      used.push(current);
      if (action.op === "drag") {
        // A drop is input to the app it lands in, which then also takes the keys.
        current = (await look.windowAt(action, "to_")) ?? current;
        used.push(current);
      }
    } else if (action.op === "scroll") {
      const at = "x" in action ? await look.windowAt(action) : await look.underPointer();
      used.push(at ?? current);
    } else if (action.op === "type" || action.op === "key") {
      used.push(current);
    }
  }
  return used;
}

/**
 * Each app once, the first window of each, dropping windows without an app (policy.py `_distinct`).
 * @param {{ app: string }[]} used
 * @returns {{ app: string }[]}
 */
export function distinct(used) {
  const seen = new Map();
  for (const window of used) if (window.app && !seen.has(window.app)) seen.set(window.app, window);
  return [...seen.values()];
}

/**
 * Apps a call would act in that the user has not allowed, here or always (policy.py `new_apps`).
 * @param {{ app: string, appId?: string }[]} windows  distinct
 * @param {{ sessionApps: Set<string>, allowed: string[], blocked: string[] }} lists
 * @returns {string[]}
 */
export function newApps(windows, { sessionApps, allowed, blocked }) {
  return windows
    .filter((window) => !sensitiveKind(window)
      && !isOwnWindow({ app: window.app, appId: window.appId, title: "-" })
      // A blocked app is refused when the call runs, so there is nothing to ask.
      && !blockedWindow(window, blocked)
      && !appAllowed(window.app, sessionApps, allowed))
    .map((window) => window.app);
}

/**
 * Which coordinates a model answers in: the option's choice, or by the model's name, pixels when it says nothing
 * (policy.py `coordinate_mode`; every model reaches the engine through a provider, as Studio's cloud models do, so an
 * unknown encoder means pixels).
 * @param {string} setting  `auto`, `pixels`, or `grid`
 * @param {string} model  the model's id
 * @returns {"pixels" | "grid"}
 */
export function coordinateMode(setting, model) {
  if (setting === "pixels" || setting === "grid") return setting;
  return typeof model === "string" && GRID_MODEL.test(model) ? "grid" : "pixels";
}

/**
 * An agent's computer-use options: the definition's, the agent's own over them, the `littlewhale` values where the
 * feature is not mounted. The always-allowed list loses what asks every time, the engine's own client, and what is
 * blocked, since blocking wins (policy.py `allow_app`, `block_app`).
 * @param {{ agentOptions?: Record<string, Record<string, object>> }} definition
 * @param {{ id: string }} agent
 * @param {Record<string, Record<string, unknown>>} options  every feature's options
 * @returns {{ use: boolean, coordinates: string, allowedApps: string[], blockedApps: string[], grantIdleMinutes: number }}
 */
export function computerOptions(definition, agent, options) {
  const own = { ...DEFAULT_OPTIONS, ...options?.["computer-use-policy"], ...definition?.agentOptions?.[agent?.id]?.["computer-use-policy"] };
  const blockedApps = appNames(own.computerBlockedApps);
  const allowedApps = appNames(own.computerAllowedApps).filter((name) => !asksEveryTime(name)
    && !isOwnWindow({ app: name, title: "-" })
    && !isBlocked(name, blockedApps));
  return {
    use: own.computerUse === true,
    coordinates: COORDINATE_SETTINGS.includes(own.computerCoordinates) ? own.computerCoordinates : "auto",
    allowedApps,
    blockedApps,
    grantIdleMinutes: own.computerGrantIdleMinutes,
  };
}

/**
 * Why an agent is not offered `computer`, as the sentence a note gives after "it …", or null: the harness turns it
 * off, or none of the agent's models sees images.
 * @param {{ use: boolean }} own
 * @param {{ models?: { input?: string[] }[] }} agent
 * @returns {string | null}
 */
export function computerRefusal(own, agent) {
  if (!own.use) return "the harness does not let it use the computer (computerUse is off)";
  const models = agent?.models ?? [];
  if (models.length && !models.some((model) => (model.input ?? ["text"]).includes("image"))) return "needs a model that sees images, and none of its models does";
  return null;
}
