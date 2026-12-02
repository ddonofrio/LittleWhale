// The Prompts view of My Little Whale: the prompt library as folders and prompts, like a Finder window.
// A path bar above the icons shows where the view is and goes back up; a double click (or Enter) opens a folder
// in place, or a prompt in its own window. Backspace or Alt+Up goes up one folder. The library is the
// repository's prompts/ folder, read through /api/prompts (see web/prompt-library.mjs).
import { iconItem, onOpen } from "/finder-items.js";
import { openWindow } from "/window.js";

// A folder with a tab, and a sheet with a folded corner, both extruded down and right like the provider icons.
const FOLDER = "M5 12h18l5 6h28v30H5Z";
const SHEET = "M12 4h28l12 12v42H12Z";
const DEFS = `
  <defs>
    <linearGradient id="lw-prompt-face" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#DDD6F8"/>
      <stop offset="1" stop-color="#BDAAF1"/>
    </linearGradient>
  </defs>`;

const desktop = () => document.getElementById("desktop");
let current = ""; // the folder the view shows, kept while My Little Whale switches between locations

/** Fill the view with the current folder's subfolders and prompts, and a path bar above them. */
export function renderPrompts(list, view) {
  const bar = document.createElement("nav");
  bar.className = "prompt-path";
  bar.setAttribute("aria-label", "Folder");
  list.before(bar);
  const note = view.querySelector(".finder-empty");
  const description = note.textContent;
  let shown = null; // the request whose answer the view may draw

  async function go(path, { focus = true } = {}) {
    const request = (shown = fetch(`/api/prompts?${new URLSearchParams({ path })}`).then((r) => (r.ok ? r.json() : null)));
    let folder;
    try {
      folder = await request;
    } catch (error) {
      console.warn("LittleWhale: could not read the prompt library.", error);
    }
    if (request !== shown || !list.isConnected) return;
    if (!folder && path) return go(""); // a folder that went away: start over at the top
    current = folder?.path ?? "";
    drawBar(folder?.trail ?? []);
    note.textContent = !folder ? "Could not read the prompt library." : current ? summary(folder.entries) : description;
    list.replaceChildren(...(folder?.entries ?? []).map(item));
    if (focus) list.querySelector(".finder-item")?.focus({ preventScroll: true });
  }

  function item(entry) {
    const folder = entry.type === "folder";
    const li = iconItem({ label: entry.label, svg: folder ? folderSvg() : sheetSvg() });
    const button = li.firstChild;
    button.title = folder ? `${entry.count} ${entry.count === 1 ? "prompt" : "prompts"}` : entry.kind ? `Kind: ${entry.kind}` : "";
    onOpen(button, () => (folder ? go(entry.path) : openPrompt(entry.path)));
    return li;
  }

  function drawBar(trail) {
    const crumbs = [{ path: "", label: "Prompts" }, ...trail];
    bar.replaceChildren();
    crumbs.forEach((crumb, i) => {
      if (i) bar.append(Object.assign(document.createElement("span"), { className: "prompt-path-separator", textContent: "›" }));
      const button = document.createElement("button");
      button.type = "button";
      button.className = "prompt-path-crumb";
      button.textContent = crumb.label;
      if (i === crumbs.length - 1) button.setAttribute("aria-current", "location");
      else button.addEventListener("click", () => go(crumb.path));
      bar.append(button);
    });
  }

  const up = () => current && go(current.split("/").slice(0, -1).join("/"));
  const onKey = (event) => {
    if (event.key === "Backspace" || (event.altKey && event.key === "ArrowUp")) {
      event.preventDefault();
      up();
    }
  };
  list.addEventListener("keydown", onKey);

  go(current, { focus: false });
  return () => {
    shown = null;
    list.removeEventListener("keydown", onKey);
    bar.remove();
  };
}

/** What a folder holds, under the path bar. */
function summary(entries) {
  const folders = entries.filter((entry) => entry.type === "folder").length;
  const prompts = entries.length - folders;
  const parts = [];
  if (folders) parts.push(`${folders} ${folders === 1 ? "folder" : "folders"}`);
  if (prompts) parts.push(`${prompts} ${prompts === 1 ? "prompt" : "prompts"}`);
  return parts.length ? parts.join(", ") : "This folder is empty.";
}

/** Open a prompt, read-only, in its own window: what it is, where it comes from, and its text. */
async function openPrompt(path) {
  const win = openWindow({ id: `prompt:${path}`, title: "Prompt", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  body.classList.add("prompt-viewer");
  body.innerHTML = `<p class="finder-empty">Loading the prompt…</p>`;

  let prompt;
  try {
    const response = await fetch(`/api/prompts?${new URLSearchParams({ file: path })}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    prompt = await response.json();
  } catch (error) {
    console.warn("LittleWhale: could not read the prompt.", error);
    body.querySelector(".finder-empty").textContent = "Could not read the prompt.";
    return;
  }

  win.querySelector(".window-title").textContent = prompt.name;
  win.setAttribute("aria-label", prompt.name);
  body.innerHTML = `
    <header class="prompt-viewer-head">
      <h3 class="finder-title"></h3>
      <p class="prompt-viewer-where"></p>
      <dl class="prompt-viewer-facts"></dl>
    </header>
    <div class="prompt-viewer-toolbar">
      <button type="button" class="form-button">Copy</button>
    </div>
    <pre class="prompt-text"></pre>`;
  body.querySelector(".finder-title").textContent = prompt.name;
  body.querySelector(".prompt-viewer-where").textContent = prompt.trail.slice(0, -1).map((crumb) => crumb.label).join(" › ");
  const facts = body.querySelector(".prompt-viewer-facts");
  for (const [label, value] of [["Kind", prompt.kind], ["Used", prompt.used], ["Source", prompt.source]]) {
    if (!value) continue;
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    facts.append(dt, dd);
  }
  body.querySelector(".prompt-text").textContent = prompt.text;

  const copy = body.querySelector(".prompt-viewer-toolbar button");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(prompt.text);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Could not copy";
    }
    setTimeout(() => (copy.textContent = "Copy"), 1500);
  });
}

function folderSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <path d="${FOLDER}" transform="translate(5 5)" fill="#3B21A0" stroke="#7A63D0"/>
    <path d="M56 18l5 5M56 48l5 5M5 48l5 5" stroke="#7A63D0"/>
    <path d="${FOLDER}" fill="url(#lw-prompt-face)" stroke="#F0ECFC"/>
    <path d="M5 24h51" stroke="#7A63D0" fill="none"/></svg>`;
}

function sheetSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <path d="${SHEET}" transform="translate(4 4)" fill="#3B21A0" stroke="#7A63D0"/>
    <path d="M52 16l4 4M52 58l4 4M12 58l4 4" stroke="#7A63D0"/>
    <path d="${SHEET}" fill="url(#lw-prompt-face)" stroke="#F0ECFC"/>
    <path d="M40 4v12h12" fill="#F0ECFC" stroke="#7A63D0"/>
    <path d="M19 26h26M19 32h26M19 38h18M19 44h22" stroke="#3B21A0" stroke-width="2" stroke-linecap="round" fill="none"/></svg>`;
}
