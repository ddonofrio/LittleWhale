// The Prompts view of My Little Whale: the prompt library (the repository's prompts/ folder, read through
// /api/prompts) as a library view of folders and prompts. A prompt opens, read-only, in its own window.
import { FACE, FACE_DEFS, factList, renderLibrary, textBlock } from "/library-view.js";
import { openWindow } from "/window.js";

// A sheet with a folded corner, extruded down and right like the provider icons.
const SHEET = "M12 4h28l12 12v42H12Z";
const state = { path: "" };
const desktop = () => document.getElementById("desktop");

/** Fill the view with the prompt library. */
export function renderPrompts(list, view) {
  return renderLibrary(list, view, {
    api: "/api/prompts",
    root: "Prompts",
    noun: ["prompt", "prompts"],
    state,
    itemSvg: sheetSvg,
    itemTitle: (entry) => (entry.kind ? `Kind: ${entry.kind}` : ""),
    open: (entry) => openPrompt(entry.path),
  });
}

/** Open a prompt, read-only, in its own window: what it is, where it comes from, and its text. */
export async function openPrompt(path) {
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
  const head = document.createElement("header");
  head.innerHTML = `<h3 class="finder-title"></h3><p class="library-where"></p>`;
  head.querySelector(".finder-title").textContent = prompt.name;
  head.querySelector(".library-where").textContent = prompt.trail.slice(0, -1).map((crumb) => crumb.label).join(" › ");
  head.append(factList([["Kind", prompt.kind], ["Used", prompt.used], ["Source", prompt.source]]));
  body.replaceChildren(head, textBlock(prompt.text));
}

export function sheetSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${FACE_DEFS}
    <path d="${SHEET}" transform="translate(4 4)" fill="#3B21A0" stroke="#7A63D0"/>
    <path d="M52 16l4 4M52 58l4 4M12 58l4 4" stroke="#7A63D0"/>
    <path d="${SHEET}" fill="${FACE}" stroke="#F0ECFC"/>
    <path d="M40 4v12h12" fill="#F0ECFC" stroke="#7A63D0"/>
    <path d="M19 26h26M19 32h26M19 38h18M19 44h22" stroke="#3B21A0" stroke-width="2" stroke-linecap="round" fill="none"/></svg>`;
}
