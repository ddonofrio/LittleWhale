# browser-agent-policy

## What it does

Decides whether an agent given the [browser tools](../../tools/browser/README.md) has a browser, whether its window shows, and what that browser may do on its own, ask the user about first, or never do, per site: opening a site, signing in, sending a form, a click whose words buy, send, or delete, a click on something without a label, running a script, and reading the browser's history. It also names the addresses on this computer or its network the browser may open, whether a script may run in a page of the agents' own, and which servers on this computer are the project's own. Password and payment fields and uploads are refused whatever the options say.

## How to use it

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `browserAgent` | select, per agent: `off`, `headless`, `visible` | No browser (the tools are not offered, with a note); the engine's own browser without a window; in a window the user watches | headless | headless | off | visible |
| `browserPermissions` | rules (≤ 200): `site`, then `open`, `signIn`, `submit`, `click`, `unlabelled`, `script`, each `allow`, `ask`, or `block` | Per site; the most specific site decides; `*` replaces the defaults, under which every kind asks | [] | `*` allows all | `*` allows all | [] |
| `browserHistory` | select: `allow`, `ask`, `block` | Whether `browser_history` reads the browser's visits | ask | allow | allow | ask |
| `browserLocalOrigins` | list (≤ 100) | Origins on this computer or its network the browser may open (`http://localhost:3000`); any other loopback or private address is refused, but for the project's own servers (below) | [] | [] | [] | [] |
| `browserFileScripts` | select, per agent: `block`, `allow` | Whether `browser_evaluate` runs in a page opened from a file of the workspace: refused, or run without asking, there only | block | block | block | block |

```js
options: {
  "browser-agent-policy": {
    browserPermissions: [
      { site: "*", open: "ask", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "block" },
      { site: "docs.python.org", open: "allow", signIn: "block", submit: "block", click: "ask", unlabelled: "allow", script: "block" },
    ],
    browserLocalOrigins: ["http://localhost:5173"],
  },
},
agentOptions: {
  researcher: { "browser-agent-policy": { browserAgent: "visible" } },
  qa: { "browser-agent-policy": { browserFileScripts: "allow" } },
},
```

**What asks.** A site is opened without asking when a rule allows it, the user's last message names it (`example.com`, or `wikipedia` for `wikipedia.org`), the user approved it or the agent reached it earlier in the session, or the page the agent last read links to it; otherwise `open` decides. A form send whose password field holds a value is a sign-in (`signIn`); a form that posts, or has a password field, is a send (`submit`); a button or link whose words buy, pay, send, post, delete, subscribe, sign in, or confirm, in several languages, is a consequential click (`click`); a point with no role, name, or link, and a letter, digit or sign pressed outside a field, is an unlabelled click (`unlabelled`), asked once per site per session; a script is asked about every time, shown verbatim, unless its site's rule allows scripts. An ask is an approval through the engine's approval flow ([approval-flow](../approval-flow/README.md)), its reason the question and what it is about:

```
Click “Buy now” on example.com?
button “Buy now”
```

The texts the model reads ([`rules.mjs`](rules.mjs)) are Studio's: `The user declined that click on example.com. Do something else, or ask them.`, `Not done: the website policy blocks bad.com.`, `Not done: that is a password or payment field; ask the user to fill it in themselves in the browser.`, `Not done: uploading files is not something the browser agent can do; ask the user to do it.`, `The user doesn't let the agent run scripts on pages.`, `The user doesn't let the agent read their browsing history.`; and LittleWhale's own where Studio has none: a rule that blocks a kind Studio can only allow or ask about (`Not done: the user does not let the agent sign in on example.com.`), and a question nobody can answer (`Not done: that click on example.com needs the user's approval, and nobody can approve it in this run. …`).

**The project's own servers.** A page served by the project the agents work on is the project's own page, as a file of the environment is: any agent of the run opens it, clicks, types, and takes screenshots with no question and no origin named, in any harness. What makes a server the project's is not what a model or a page says, but that a shell command of this run, under the OS sandbox, started it: the port asked for is listened on, at that moment, by processes that descend from the run's sandboxed launches, and by no other ([os-sandbox](../os-sandbox/README.md#the-runs-own-servers)). Everything else on this computer keeps the rules above: LittleWhale's own server, a model's server, another project's.

- The check runs when a page is asked for and again for each connection the browser makes, so a page closes when its server ends, whoever takes its port next. The model then reads `the server on 127.0.0.1:5173 is no longer running, so its page cannot be used. …` with how to start it.
- A refused address of this computer names the servers of the run that are up (`This project's servers running now: http://127.0.0.1:5173.`), so an agent that starts fresh finds them, or else says how to start one: `start it with bash, the command ending in "> $TMPDIR/server.log 2>&1 & sleep 5; cat $TMPDIR/server.log", which keeps its log out of the project`: a command's `TMPDIR` is the environment's `.littlewhale/tmp`. On macOS such a server lives until the node closes, past the call and the agent that started it; on Linux it ends with its command, so the text on starting one is left out there.
- Password and payment fields and uploads stay refused, and a script follows `browserFileScripts`. A form or a link that leads to another site follows that site's rules. Another site's page can send no request to the project's server.
- Network-egress's allowed sites do not list the project's servers, which are not websites; a blocked site that names this computer (`127.0.0.1`) does close them.

**Scripts in the agent's own pages.** A page opened with `browser_navigate` from a file of the workspace (the environment's folder) is the agent's own work, so a script there is decided by `browserFileScripts` alone, never by a site rule, and nobody is asked. With `allow` the script runs at once, as on a site whose rule allows scripts, and its value comes back as JSON with the same limits (`File: out/board.html`, then `Returned: [255,0,0,255]`); it is how a model without vision reads a canvas's pixels, measures an element, or looks at a value twice with an `await` between. With `block` the model reads `Not done: scripts don't run in the workspace's own pages in this harness; read it with browser_snapshot or browser_find, act on it with browser_click or browser_type, or put the script in the file itself and open the file again.` Once a file's page has gone to a site, it is that site's page, and its site's rule decides.

A page of the project's own server follows the same option. What a script in a file's page can reach is what the page's own scripts already reach, since the script runs in the page as they do: the page's origin is `http://workspace.littlewhale.invalid`, which serves the workspace's other files and nothing else, to `GET` and `HEAD` only (any other method is answered 405, so no file is written); every other request it sends, from the page, its frames, or its workers, must go where the browser may open a page: the browser's route refuses one to an address network-egress's website policy disallows (as it refuses a navigation there), and the browser's proxy lets through the origins `browserLocalOrigins` names and public addresses, and refuses any other loopback or private address. The route does not see WebSockets, so every answer under that origin carries a `Content-Security-Policy` whose `connect-src` names `http:`, `https:`, `blob:` and `data:` only: a file's page, and a worker it starts, opens no WebSocket, and the page cannot loosen that. A file's page reaches no other agent's browser, no cookie of the user's, and no file outside the workspace.

**Addresses.** Network-egress's website policy (`websiteAllowedDomains`, `websiteBlockedDomains`) applies to every page the browser opens or sends a form to; with network-egress's `shellNetwork` at `deny`, the browser tools are not offered.

Behaviors: `private-refused`, `local-named`, `own-server-opens`, `other-server-refused`, `own-server-gone`, `own-server-forwards`, `own-server-foreign-page`, `own-server-script`, `redirect-withheld`, `website-policy`, `fenced`, `long-page-cut`, `open-asks`, `named-opens`, `linked-opens`, `sign-in-asks`, `submit-asks`, `click-asks`, `unlabelled-asks`, `script-asks`, `secret-blocked`, `upload-blocked`, `always-remembered`, `no-answerer`, `network-denied`, `download-not-kept`, `file-script-blocked`, `file-script-allowed`, `file-script-reach`, `file-script-website-policy`, `file-script-site-unchanged`, `file-script-throws`, `file-script-waits`.

## How it works

The feature mounts nothing. The browser family's `compile` reads its options for each agent (`browserOptions`), with the `littlewhale` values where the feature is not mounted, and network-egress's website policy, and gives them to the family's plugin; the plugin's executor asks the gates in [`rules.mjs`](rules.mjs) (`gateNavigation`, `gateElement`, `gateUnlabelled`, `gateScript`, `gateFileScript` in a file's page, `gateHistory`) before each action, and puts an `ask` to the user through DeepSeek Harness's approval service, describing it to approval-flow (permission `browser_<kind>`, the site as the pattern) so an `always` answer covers the same question later.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8): `studio/frontend/src/features/browser/agent/gate.ts` (the navigation and element gates, the consequential words in every language, the user's words naming a site, the website policy's texts) and `permissions.ts` (site patterns and their specificity), with Studio's defaults; Studio's "browsing", "actions", "unlabelled", and "scripts" per site, and its global history access, become these options. Studio has one `actions` switch for sign-ins, form sends, and consequential clicks; here each has its own, and each kind may also block. DeepSeek Harness's experimental Playwright browser and Kilo Code's lack of one give their presets. `browserFileScripts` is LittleWhale's own: in Studio a file's tab is a preview where scripts never run, which `block` keeps.

## Limits

- **How the rule on the project's servers could be fooled.** A server of the run that only passes requests on to another local service would show that service as the project's. On macOS, with network-egress's proxy modes or `deny`, the sandbox denies the server that connection. Where the sandbox leaves the network open (`shellNetwork` at `allow`; on Linux, any mode but `deny`), and through a Unix socket, it could; the run's commands already reach that service themselves there, so the browser opens nothing new.
- A port that any other program also listens on, on another address of this computer, is not the project's, even while the run's server is up: take another port.
- A server started by a command that ran outside the OS sandbox (`sandbox` at `off` or `software`, or an approved escalation) is not the project's; name its origin.
- The browser's route does not see WebSockets. A page of the project's server may open one, which hot reload needs, to its own server and, where a website policy is set, also to a public site the policy blocks; and another site's page could open one to the project's server.

- Site rules match a host, not a port: `127.0.0.1` covers every port of it. `browserLocalOrigins` names origins, ports included.
- "Named by the user" reads the user's last message to the agent; a subagent's is its brief.
- A script allowed in a file's page is not shown to anyone before it runs. Where no website policy is set, it may send what it reads (the workspace's files included) to any public address, as the page's own scripts may; a website policy limits that to the sites it allows. A request whose page Playwright cannot name, such as a worker's, is held to the website policy while any page of the agent's browser shows a file.
- A site's page's own requests, apart from its navigations, follow the proxy's address rules only, not the website policy.
- The `unsloth` preset shows the browser's window, as Studio's panel does; on a machine without a display, choose `headless`.
