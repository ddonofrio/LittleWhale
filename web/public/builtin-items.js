// The items that come with LittleWhale in the Agents, Swarms, and Harnesses views: they sit in a LittleWhale folder
// after the Add icon, like the Vendor folder of the Prompts and Tools views. Opening the folder shows them in place,
// with the same path bar as those views to go back; their forms open read-only, with Duplicate to make one of the
// user's own.
import { request } from "/api.js";
import { iconItem, onOpen } from "/finder-items.js";
import { folderSvg, pathBar } from "/library-view.js";
import { closeWindow, setWindowCloseHandler } from "/window.js";

/**
 * The folder of a view's predefined items, and the path bar above `list` that shows where the view is.
 * `head(add, count)` gives the icons that come first: Add and the folder, or none while the folder is open.
 * `redraw` draws the view again; `stop()` removes the path bar.
 */
export function builtinFolder(list, viewLabel, redraw) {
  const state = { open: false };
  const bar = pathBar(list, (path) => {
    state.open = path === "LittleWhale";
    redraw();
  });
  state.head = (add, count) => {
    bar.draw([{ path: "", label: viewLabel }, ...(state.open ? [{ path: "LittleWhale", label: "LittleWhale" }] : [])]);
    if (state.open) return [];
    if (!count) return [add];
    const folder = iconItem({ label: "LittleWhale", svg: folderSvg() });
    folder.firstChild.dataset.builtinFolder = "true";
    folder.firstChild.title = `${count} predefined by LittleWhale`;
    onOpen(folder.firstChild, () => {
      state.open = true;
      redraw();
    });
    return [add, folder];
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
  note.querySelector("p").textContent = `This ${noun} comes with LittleWhale and cannot be changed. Duplicate it to make one of your own.`;
  note.querySelector("button").addEventListener("click", async () => {
    const { id, builtin, ...fields } = item;
    try {
      await request("POST", url, { ...fields, name: `${item.name} copy`.slice(0, 80) });
      document.dispatchEvent(new Event(changed));
      closeWindow(win.dataset.windowId);
    } catch (error) {
      console.warn(`LittleWhale: could not duplicate the ${noun}.`, error);
    }
  });
  form.before(note);
}
