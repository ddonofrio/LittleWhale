// A library view of My Little Whale, like a Finder window: a library's folders and items as icons, with a path
// bar above them that shows where the view is and goes back up. A double click (or Enter) opens a folder in
// place, or an item the way its library says; Backspace or Alt+Up goes up one folder. The Prompts and Tools
// views are library views over /api/prompts and /api/tools.
import { iconItem, onOpen } from "/finder-items.js";

// A folder with a tab, extruded down and right like the provider icons.
const FOLDER = "M5 12h18l5 6h28v30H5Z";
export const FACE_DEFS = `
  <defs>
    <linearGradient id="lw-library-face" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#DDD6F8"/>
      <stop offset="1" stop-color="#BDAAF1"/>
    </linearGradient>
  </defs>`;
export const FACE = "url(#lw-library-face)";

/**
 * Fill a view with a library's folders and items.
 * @param {HTMLElement} list the view's item list
 * @param {HTMLElement} view the view
 * @param {{ api: string, root: string, noun: [string, string], state: { path: string }, itemSvg: (entry) => string,
 *   itemTitle: (entry) => string, open: (entry) => void }} library
 *   `api` is the library's endpoint; `root` names its top folder in the path bar; `noun` is what an item is
 *   called, singular and plural; `state.path` is the folder shown, kept across visits; `itemSvg` and
 *   `itemTitle` draw an item's icon and tooltip; `open` opens an item.
 * @returns {() => void} stops the view
 */
export function renderLibrary(list, view, library) {
  const bar = pathBar(list, go);
  const note = view.querySelector(".finder-empty");
  const description = note.textContent;
  let shown = null; // the request whose answer the view may draw

  async function go(path, { focus = true } = {}) {
    const request = (shown = fetch(`${library.api}?${new URLSearchParams({ path })}`).then((r) => (r.ok ? r.json() : null)));
    let folder;
    try {
      folder = await request;
    } catch (error) {
      console.warn(`LittleWhale: could not read ${library.api}.`, error);
    }
    if (request !== shown || !list.isConnected) return;
    if (!folder && path) return go(""); // a folder that went away: start over at the top
    library.state.path = folder?.path ?? "";
    bar.draw([{ path: "", label: library.root }, ...(folder?.trail ?? [])]);
    note.textContent = !folder ? "Could not read the library." : library.state.path ? summary(folder.entries) : description;
    list.replaceChildren(...(folder?.entries ?? []).map(item));
    if (focus) list.querySelector(".finder-item")?.focus({ preventScroll: true });
  }

  function item(entry) {
    const folder = entry.type === "folder";
    const li = iconItem({ label: entry.label, svg: folder ? folderSvg() : library.itemSvg(entry) });
    const button = li.firstChild;
    button.title = folder ? count(entry.count, library.noun) : library.itemTitle(entry);
    onOpen(button, () => (folder ? go(entry.path) : library.open(entry)));
    return li;
  }

  /** What a folder holds, under the path bar. */
  function summary(entries) {
    const folders = entries.filter((entry) => entry.type === "folder").length;
    const parts = [];
    if (folders) parts.push(count(folders, ["folder", "folders"]));
    if (entries.length - folders) parts.push(count(entries.length - folders, library.noun));
    return parts.length ? parts.join(", ") : "This folder is empty.";
  }

  go(library.state.path, { focus: false });
  return () => {
    shown = null;
    bar.remove();
  };
}

/**
 * The path bar above a view's item list: a crumb per folder from the top one down, each but the last going back
 * to its folder. Backspace or Alt+Up in the list goes up one folder. The Prompts, Tools, Agents, Swarms,
 * Harnesses, and Workflows views share it.
 * @param {HTMLElement} list the view's item list
 * @param {(path: string) => void} go shows the folder at a crumb's `path`
 * @returns {{ draw: (crumbs: { path: string, label: string }[]) => void, remove: () => void }}
 */
export function pathBar(list, go) {
  const bar = document.createElement("nav");
  bar.className = "library-path";
  bar.setAttribute("aria-label", "Folder");
  list.before(bar);
  let crumbs = [];

  function draw(next) {
    crumbs = next;
    bar.replaceChildren();
    crumbs.forEach((crumb, i) => {
      if (i) bar.append(Object.assign(document.createElement("span"), { className: "library-path-separator", textContent: "›" }));
      const button = document.createElement("button");
      button.type = "button";
      button.className = "library-path-crumb";
      button.textContent = crumb.label;
      if (i === crumbs.length - 1) button.setAttribute("aria-current", "location");
      else button.addEventListener("click", () => go(crumb.path));
      bar.append(button);
    });
  }

  const onKey = (event) => {
    if (event.key === "Backspace" || (event.altKey && event.key === "ArrowUp")) {
      event.preventDefault();
      if (crumbs.length > 1) go(crumbs[crumbs.length - 2].path);
    }
  };
  list.addEventListener("keydown", onKey);

  return {
    draw,
    remove() {
      list.removeEventListener("keydown", onKey);
      bar.remove();
    },
  };
}

const count = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;

export function folderSvg(face = FACE) {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${face === FACE ? FACE_DEFS : ""}
    <path d="${FOLDER}" transform="translate(5 5)" fill="#3B21A0" stroke="#7A63D0"/>
    <path d="M56 18l5 5M56 48l5 5M5 48l5 5" stroke="#7A63D0"/>
    <path d="${FOLDER}" fill="${face}" stroke="#F0ECFC"/>
    <path d="M5 24h51" stroke="#7A63D0" fill="none"/></svg>`;
}

/** A labeled block of text with a Copy button, as prompt and tool windows show prompts. */
export function textBlock(text) {
  const block = document.createElement("div");
  block.className = "library-text";
  block.innerHTML = `<button type="button" class="form-button library-copy">Copy</button><pre class="prompt-text"></pre>`;
  block.querySelector("pre").textContent = text;
  const copy = block.querySelector("button");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Could not copy";
    }
    setTimeout(() => (copy.textContent = "Copy"), 1500);
  });
  return block;
}

/** A definition list of the facts that have a value. */
export function factList(facts) {
  const dl = document.createElement("dl");
  dl.className = "library-facts";
  for (const [label, value] of facts) {
    if (value === null || value === undefined || value === "") continue;
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    dl.append(dt, dd);
  }
  return dl;
}
