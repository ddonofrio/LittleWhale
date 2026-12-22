// The items that come with LittleWhale in the Agents, Swarms, Harnesses, and Workflows views: they sit in folders
// after the Add icon, like the folders of the Prompts and Tools views. Each item says the folder it shows in
// (`folder`, from web/builtins.mjs): LittleWhale's own in LittleWhale, other projects' in Vendor, one folder per
// project. Opening a folder shows what it holds in place, with the same path bar as those views to go back; the
// items' forms open read-only, with Duplicate to make one of the user's own.
import { request } from "/api.js";
import { iconItem, onOpen } from "/finder-items.js";
import { folderSvg, pathBar } from "/library-view.js";
import { closeWindow, setWindowCloseHandler } from "/window.js";

/**
 * The folders of a view's predefined items, and the path bar above `list` that shows where the view is.
 * `items(all)` gives the items the view shows where it is: the user's own at the top, the predefined ones of the
 * open folder inside it. `head(add, all)` gives the icons that come first: at the top, Add and the folders; inside a
 * folder, its subfolders. `redraw` draws the view again; `stop()` removes the path bar.
 */
export function builtinFolder(list, viewLabel, redraw) {
  const state = { path: [] };
  const go = (path) => {
    state.path = path;
    redraw();
  };
  const bar = pathBar(list, (key) => go(key ? key.split("\n") : []));
  const within = (item) => item.builtin && state.path.every((label, i) => item.folder?.[i] === label);
  state.items = (all) => (state.path.length ? all.filter((item) => within(item) && item.folder.length === state.path.length) : all.filter((item) => !item.builtin));
  state.head = (add, all) => {
    bar.draw([{ path: "", label: viewLabel }, ...state.path.map((label, i) => ({ path: state.path.slice(0, i + 1).join("\n"), label }))]);
    const counts = new Map();
    for (const item of all) {
      if (!within(item) || item.folder.length <= state.path.length) continue;
      const label = item.folder[state.path.length];
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const folders = [...counts].map(([label, count]) => {
      const folder = iconItem({ label, svg: folderSvg() });
      folder.firstChild.dataset.builtinFolder = label;
      folder.firstChild.title = `${count} predefined`;
      onOpen(folder.firstChild, () => go([...state.path, label]));
      return folder;
    });
    return state.path.length ? folders : [add, ...folders];
  };
  state.stop = () => bar.remove();
  return state;
}

/**
 * Make a predefined item's form read-only: nothing in it can change and closing it saves nothing. A note above it
 * offers Duplicate, which saves a copy as one of the user's own (POST to `url`) and announces `changed`.
 */
export function lockBuiltin(win, form, { item, noun, url, changed }) {
  setWindowCloseHandler(win, null);
  form.inert = true;
  form.classList.add("builtin-form");
  form.querySelector(".provider-form-buttons")?.setAttribute("hidden", "");
  const note = document.createElement("div");
  note.className = "builtin-note";
  note.innerHTML = `<p></p><button type="button" class="form-button primary">Duplicate</button>`;
  note.querySelector("p").textContent = `This built-in ${noun} is read-only. Duplicate it to edit your own copy.`;
  note.querySelector("button").addEventListener("click", async () => {
    const { id, builtin, folder, ...fields } = item;
    try {
      // A workflow's copy takes a copy of its options (the model its agents without one run on).
      await request("POST", url, { ...fields, name: `${item.name} copy`.slice(0, 80), ...(noun === "workflow" ? { optionsFrom: id } : {}), ...(noun === "agent" ? { copyOf: id } : {}) });
      document.dispatchEvent(new Event(changed));
      closeWindow(win.dataset.windowId);
    } catch (error) {
      console.warn(`LittleWhale: could not duplicate the ${noun}.`, error);
    }
  });
  form.before(note);
}
