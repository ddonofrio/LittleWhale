// The items that come with LittleWhale in the Agents, Swarms, and Harnesses views: they sit in a LittleWhale folder
// after the Add icon, like the Vendor folder of the Prompts and Tools views. Opening the folder shows them in place,
// after an icon that goes back; their forms open read-only, with Duplicate to make one of the user's own.
import { request } from "/api.js";
import { iconItem, onOpen } from "/finder-items.js";
import { folderSvg } from "/library-view.js";
import { closeWindow, setWindowCloseHandler } from "/window.js";

/**
 * The folder of a view's predefined items. `head(add, count)` gives the icons that come first: Add and the folder,
 * or, while the folder is open, the icon that goes back to `viewLabel`. `redraw` draws the view again.
 */
export function builtinFolder(viewLabel, redraw) {
  const state = { open: false };
  state.head = (add, count) => {
    if (state.open) {
      const back = iconItem({ label: `Back to ${viewLabel}`, svg: backSvg(), className: "finder-add" });
      back.firstChild.title = `Back to your ${viewLabel.toLowerCase()}`;
      onOpen(back.firstChild, () => {
        state.open = false;
        redraw();
      });
      return [back];
    }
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

function backSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M38 16 22 32l16 16" fill="none" stroke="#BDAAF1" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
