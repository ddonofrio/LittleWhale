// The browser-agent-policy feature: whether an agent's browser runs, with or without a window, and what that browser
// may do on its own, ask the user about first, or never do, per site: opening a site, signing in, sending a form, a
// click that buys, sends, or deletes, a click on something without a label, running a script, and reading the
// browser's history; which addresses on this computer or its network it may open; whether a script runs in a page the
// agent opened from a file of its own folder. Password and payment fields and uploads are always refused. The rules
// are rules.mjs; the browser family (tools/browser) reads these options in its compile and applies them in its
// plugin, so this feature mounts nothing of its own.
import { ACTIONS, BROWSER_MODES, FILE_SCRIPT_ACTIONS, KINDS, MAX_SITE_RULES } from "./rules.mjs";

const ACTION_TEXT = { allow: "Allow", ask: "Ask", block: "Block" };

const KIND_TEXT = {
  open: ["Open a site", "Opening a site the user did not name and no page linked to."],
  signIn: ["Sign in", "Sending a form whose password field holds a value."],
  submit: ["Send a form", "Sending a form that posts, or one with a password field."],
  click: ["Consequential click", "A click on a button or link whose words buy, pay, send, post, delete, subscribe, sign in, or confirm."],
  unlabelled: ["Unlabelled click", "A click or drag on a point with no role, name, or link, such as a canvas; asked once per site."],
  script: ["Run a script", "browser_evaluate; asked every time unless allowed, with the script shown."],
};

const FILE_SCRIPT_TEXT = {
  block: ["Block", "browser_evaluate is refused in a page opened from a file; the agent reads it with browser_snapshot and browser_find."],
  allow: ["Allow", "browser_evaluate runs without asking in a page opened from a file of the agent's folder, and only there."],
};

const MODE_TEXT = {
  off: ["Off", "The browser tools are not offered, and a note says why."],
  headless: ["Without a window", "The engine drives its own Chrome or Chromium without showing it."],
  visible: ["In a window", "The engine drives its own Chrome or Chromium in a window the user can watch."],
};

export default {
  id: "browser-agent-policy",
  title: "Browser agent",
  summary: "Whether agents drive a browser, shown or not, and what it may do on its own, ask about first, or never do on each site.",
  options: [
    {
      id: "browserAgent",
      kind: "select",
      perAgent: true,
      label: "Browser",
      help: "Whether an agent given the browser tools has a browser, one of its own that the engine drives, and whether its window shows. It needs Chrome or Chromium on this machine.",
      choices: BROWSER_MODES.map((id) => ({ id, label: MODE_TEXT[id][0], help: MODE_TEXT[id][1] })),
      presets: { littlewhale: "headless", deepseek: "headless", kilo: "off", unsloth: "visible" },
      from: { deepseek: "browser-use-playwright-mcp: a headless Chromium per session (experimental)", kilo: "no browser agent (browser_open only opens a page for the user)", unsloth: "the browser panel beside the chat, which the user watches" },
    },
    {
      id: "browserPermissions",
      kind: "rules",
      maxItems: MAX_SITE_RULES,
      label: "Site permissions",
      help: "What the browser may do on its own (allow), only after the user approves (ask), or never (block), per site. A site is a host, which covers its subdomains, *.host for the subdomains only, or * for every site, in place of the defaults (every kind asks). The most specific site that matches decides. Password and payment fields and uploads are refused whatever these say.",
      fields: [
        { id: "site", kind: "text", maxLength: 253, label: "Site", help: "example.com (and its subdomains), *.example.com (only the subdomains), or * for every site." },
        ...KINDS.map((id) => ({
          id,
          kind: "select",
          label: KIND_TEXT[id][0],
          help: KIND_TEXT[id][1],
          choices: ACTIONS.map((action) => ({ id: action, label: ACTION_TEXT[action] })),
        })),
      ],
      presets: {
        littlewhale: [],
        deepseek: [{ site: "*", open: "allow", signIn: "allow", submit: "allow", click: "allow", unlabelled: "allow", script: "allow" }],
        kilo: [{ site: "*", open: "allow", signIn: "allow", submit: "allow", click: "allow", unlabelled: "allow", script: "allow" }],
        unsloth: [],
      },
      from: {
        deepseek: "no site gate: the Playwright MCP tools act without asking",
        kilo: "no browser agent",
        unsloth: "Settings > Browser > Agent permissions (browsing, actions, unlabelled, scripts per site; every kind asks by default)",
      },
    },
    {
      id: "browserHistory",
      kind: "select",
      label: "Reading the history",
      help: "Whether browser_history reads the pages the agent's browser visited without asking, after the user approves, or never.",
      choices: ACTIONS.map((id) => ({ id, label: ACTION_TEXT[id] })),
      presets: { littlewhale: "ask", deepseek: "allow", kilo: "allow", unsloth: "ask" },
      from: { deepseek: "no history tool", kilo: "no history tool", unsloth: "Settings > Browser > History access (ask, allow, never)" },
    },
    {
      id: "browserLocalOrigins",
      kind: "list",
      maxItems: 100,
      maxLength: 2048,
      label: "Local addresses",
      help: "Origins on this computer or its network the browser may open, such as http://localhost:3000. Opening one still follows the site permissions. A server the run's own agents started with shell commands under the OS sandbox needs no entry: its pages open as files of their folder do. Any other loopback or private address is refused, and so is a public name that resolves to one.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { unsloth: "the desktop panel opens a local address only in the tab where the user typed it" },
    },
    {
      id: "browserFileScripts",
      kind: "select",
      perAgent: true,
      label: "Scripts in its own pages",
      help: "Whether browser_evaluate may run, without asking, in a page of the agents' own, opened from a file of their folder or from a server they started there, for example to read the colour of a canvas's pixel, measure an element, or read a value twice. Such a page is their own work, and nobody sees the script before it runs: it reaches the folder's other files, read only, and the addresses the browser may open, the website access policy included; a file's page opens no WebSocket. A site's page keeps its site permissions, even when a file's page went to it.",
      choices: FILE_SCRIPT_ACTIONS.map((id) => ({ id, label: FILE_SCRIPT_TEXT[id][0], help: FILE_SCRIPT_TEXT[id][1] })),
      presets: { littlewhale: "block", deepseek: "block", kilo: "block", unsloth: "block" },
      from: { unsloth: "a file tab is a preview, where scripts do not run" },
    },
  ],
  behaviors: [
    { id: "private-refused", text: "Navigating to http://192.168.1.1 fails with Studio's not-a-public-address error before the browser loads anything.", on: "scripted" },
    { id: "local-named", text: "A loopback address opens only when browserLocalOrigins names its origin; another is refused as not a public address.", on: "scripted" },
    { id: "own-server-opens", text: "A page served by a server the run's agents started under the OS sandbox opens, is clicked, and is seen without asking, by another agent than the one that started it, with no origin named.", on: "scripted" },
    { id: "other-server-refused", text: "A loopback port the run's sandboxed commands do not serve is refused, LittleWhale's own included, also when a page or a redirect of the run's own server leads there.", on: "scripted" },
    { id: "own-server-gone", text: "When the run's server ends, its page can no longer be opened, read, or used, and the model reads how to start it.", on: "scripted" },
    { id: "own-server-forwards", text: "A server of the run that passes its requests on to another port of this computer reaches nothing there.", on: "scripted" },
    { id: "own-server-foreign-page", text: "A page of another site cannot send requests to the run's own server.", on: "scripted" },
    { id: "own-server-script", text: "A script in a page of the run's own server follows browserFileScripts, as in a file of the workspace.", on: "scripted" },
    { id: "redirect-withheld", text: "A redirect that ends on an address the browser may not open is stopped, and the result says the content is withheld.", on: "scripted" },
    { id: "website-policy", text: "A site network-egress's website policy blocks is refused before the browser opens it.", on: "scripted" },
    { id: "fenced", text: "Page text comes back inside an <untrusted_web_content> fence, and the fence's name written in the page comes back escaped.", on: "scripted" },
    { id: "long-page-cut", text: "A full snapshot of a 30 000-character page stops at 24 000 characters with the note saying how to see more.", on: "scripted" },
    { id: "open-asks", text: "Opening a site the user did not name and no page links to asks; declined, nothing opens and the model reads Studio's declined text.", on: "scripted" },
    { id: "named-opens", text: "A site the user's message names opens without asking.", on: "scripted" },
    { id: "linked-opens", text: "A link on the page the agent last read opens without asking.", on: "scripted" },
    { id: "sign-in-asks", text: "Sending a form whose password field holds a value asks as a sign-in.", on: "scripted" },
    { id: "submit-asks", text: "Sending a form that posts asks; allowed, the form is sent.", on: "scripted" },
    { id: "click-asks", text: "A click on a button whose words buy, send, or delete asks, naming the button; declined, the button is not clicked.", on: "scripted" },
    { id: "unlabelled-asks", text: "A click at a point with no label, such as a canvas, asks once per site.", on: "scripted" },
    { id: "script-asks", text: "browser_evaluate asks every time, showing the script verbatim.", on: "scripted" },
    { id: "secret-blocked", text: "Typing into a password field is refused whatever the rules say, and the field stays empty.", on: "scripted" },
    { id: "upload-blocked", text: "Clicking a file input is refused whatever the rules say.", on: "scripted" },
    { id: "always-remembered", text: "With approval-flow, an always answer to opening a site lets the agent open it again without asking.", on: "scripted" },
    { id: "no-answerer", text: "In a run whose client answers no approvals, an action that asks is not done, and the model reads that nobody can approve it.", on: "scripted" },
    { id: "network-denied", text: "With network-egress's shellNetwork deny, the browser tools are not offered, and a note says why.", on: "scripted" },
    { id: "file-script-blocked", text: "With browserFileScripts at block, browser_evaluate in a page opened from a file of the workspace is refused, and the model reads what it can do instead.", on: "scripted" },
    { id: "file-script-allowed", text: "With browserFileScripts at allow, browser_evaluate in a page opened from a file of the workspace runs without asking and returns its value as JSON, even where every site's rule blocks scripts.", on: "scripted" },
    { id: "file-script-reach", text: "A script allowed in a file's page reads the folder's other files, cannot write them, reaches a local origin browserLocalOrigins names, and cannot reach a loopback address the browser may not open.", on: "scripted" },
    { id: "file-script-website-policy", text: "A request a file's page sends, from its scripts or a worker of it, to a site network-egress's website policy blocks is refused, as a navigation there is.", on: "scripted" },
    { id: "file-script-site-unchanged", text: "With browserFileScripts at allow, a script in a site's page, one a file's page went to included, still follows its site's rule.", on: "scripted" },
    { id: "file-script-throws", text: "A script that throws in a file's page returns what it threw.", on: "scripted" },
    { id: "file-script-waits", text: "A script in a file's page that waits on a timer returns the value it reads after the wait, so a checker can look twice.", on: "scripted" },
    { id: "download-not-kept", text: "A link that downloads a file saves nothing, and the result says the browser keeps no downloads.", on: "scripted" },
  ],
  /** The options are read by the browser family's compile; the feature mounts nothing. */
  compile() {
    return {};
  },
};
