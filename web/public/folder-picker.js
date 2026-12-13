// A folder field with Browse…: a text field, and a picker that walks the machine's folders a level at a time
// (GET /api/folders), as the run window's environment folder does (runs.js), with the same look. It asks the server
// itself, so it depends on no view.

/** The folders of `path`: `{ ok, body }`, `body` `{ path, parent, folders }` or `{ error }`. */
async function readFolders(path) {
  const response = await fetch(`/api/folders?path=${encodeURIComponent(path)}`);
  return { ok: response.ok, body: await response.json().catch(() => ({})) };
}

/**
 * A folder field: `{ element, input }`. `onError(sentence)` hears a folder that cannot be read; `onChange()` hears
 * a folder chosen in the picker.
 */
export function folderField({ name = "folder", value = "", maxLength = 1024, onError = () => {}, onChange = () => {} } = {}) {
  const element = document.createElement("div");
  element.className = "folder-field";
  element.innerHTML = `
    <span class="run-folder-row"><input autocomplete="off" spellcheck="false"><button type="button" class="form-button" data-action="browse">Browse…</button></span>
    <div class="folder-picker" hidden>
      <div class="folder-picker-bar"><button type="button" class="form-button" data-picker="up">Up</button><span class="folder-picker-path"></span></div>
      <ul class="folder-picker-list"></ul>
      <div class="folder-picker-buttons"><button type="button" class="form-button primary" data-picker="choose">Use this folder</button><button type="button" class="form-button" data-picker="cancel">Cancel</button></div>
    </div>`;
  const input = element.querySelector("input");
  input.name = name;
  input.maxLength = maxLength;
  input.value = value;
  const picker = element.querySelector(".folder-picker");
  const up = picker.querySelector('[data-picker="up"]');
  let path = "";

  async function browse(target) {
    const answer = await readFolders(target).catch(() => ({ ok: false, body: {} }));
    if (!answer.ok) {
      onError(answer.body.error ?? "The folder cannot be read.");
      return;
    }
    path = answer.body.path;
    picker.querySelector(".folder-picker-path").textContent = path;
    up.disabled = !answer.body.parent;
    up.dataset.parent = answer.body.parent ?? "";
    const list = picker.querySelector(".folder-picker-list");
    list.replaceChildren(
      ...answer.body.folders.map((folder) => {
        const li = document.createElement("li");
        const item = document.createElement("button");
        item.type = "button";
        item.className = "folder-picker-item";
        item.textContent = folder;
        item.addEventListener("click", () => browse(`${path.replace(/\/$/, "")}/${folder}`));
        li.append(item);
        return li;
      }),
    );
    if (!answer.body.folders.length) list.innerHTML = `<li class="folder-picker-empty">No folders inside.</li>`;
    picker.hidden = false;
  }

  element.querySelector('[data-action="browse"]').addEventListener("click", () => browse(input.value.trim() || "~"));
  up.addEventListener("click", () => browse(up.dataset.parent));
  picker.querySelector('[data-picker="cancel"]').addEventListener("click", () => (picker.hidden = true));
  picker.querySelector('[data-picker="choose"]').addEventListener("click", () => {
    input.value = path;
    picker.hidden = true;
    onChange();
  });
  return { element, input };
}
