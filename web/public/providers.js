// The Inference Providers view of My Little Whale: Add Provider first, then every saved provider as an icon.
// Icons open with a double click (or Enter); a single click only selects. Add Provider opens the provider
// picker, and picking one shows its form, saved by Confirm or by closing the window. A provider opens its form
// again, a right click offers Delete, dragging reorders, and a right click on the empty view sorts the providers
// alphabetically or puts the online ones first. Each icon carries a dot: green only when the provider is connected with a working key.
import { iconItem, onOpen } from "/finder-items.js";
import { openMenu } from "/menu.js";
import { CUSTOM, CUSTOM_APIS, PROVIDERS, catalogEntry } from "/provider-catalog.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";

const STATUS_INTERVAL = 60_000; // how often an open view asks whether the providers answer
const DRAG_THRESHOLD = 4;

// A thick plus extruded down and right, on a 64×64 grid.
const PLUS = "M23 6h14v17h17v14H37v17H23V37H6V23h17Z";
// A server rack with cut corners, extruded the same way: the provider's mark on top, three units below.
const RACK = "M10 4h34l4 4v46H14l-4-4Z";
const RACK_UNITS = [21, 31, 41]; // top edge of each unit
const LED_GREEN = "#3DDC84";
const LED_RED = "#FF5C6C";
const DEFS = `
  <defs>
    <linearGradient id="lw-face" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#DDD6F8"/>
      <stop offset="1" stop-color="#BDAAF1"/>
    </linearGradient>
  </defs>`;

const desktop = () => document.getElementById("desktop");

/** Fill the view's item list with Add Provider and the saved providers, and keep their status current. */
export function renderProviders(list, view) {
  let providers = [];
  let status = {};
  let timer = null;

  const refresh = async () => {
    providers = await request("GET", "/api/providers").then((answer) => answer.providers);
    draw();
    checkStatus();
  };

  async function checkStatus() {
    clearTimeout(timer);
    try {
      status = await request("GET", "/api/providers/status");
    } catch {
      status = {};
    }
    if (!list.isConnected) return;
    for (const item of list.querySelectorAll("[data-provider]")) showStatus(item, status[item.dataset.provider]);
    timer = setTimeout(() => list.isConnected && checkStatus(), STATUS_INTERVAL);
  }

  function draw() {
    const add = iconItem({ label: "Add Provider", svg: plusSvg(), className: "finder-add" });
    onOpen(add.firstChild, () => openPicker());
    const items = providers.map((provider) => {
      const li = iconItem({ label: provider.name, svg: tileSvg(provider) });
      const button = li.firstChild;
      button.dataset.provider = provider.id;
      const dot = document.createElement("span");
      dot.className = "status-dot";
      const badge = document.createElement("span");
      badge.className = "model-count";
      button.append(dot, badge);
      showStatus(button, status[provider.id]);
      onOpen(button, () => openEditor(provider));
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu({
          host: desktop(),
          at: { x: event.clientX, y: event.clientY },
          items: [{ label: "Delete", action: () => remove(provider) }],
        });
      });
      makeReorderable(button, li);
      return li;
    });
    list.replaceChildren(add, ...items);
  }

  async function remove(provider) {
    await request("DELETE", `/api/providers/${provider.id}`);
    refresh();
  }

  async function saveOrder(ids) {
    providers = (await request("PUT", "/api/providers/order", { ids })).providers;
  }

  /** Dragging a provider moves it among the others; Add Provider stays first. */
  function makeReorderable(button, li) {
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const start = { x: event.clientX, y: event.clientY };
      const rect = button.getBoundingClientRect();
      const grab = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      let dragging = false;
      button.setPointerCapture(event.pointerId);

      const move = (e) => {
        if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_THRESHOLD) return;
        dragging = true;
        button.classList.add("dragging");
        const target = [...list.querySelectorAll("[data-provider]")].find((other) => {
          if (other === button) return false;
          const r = other.getBoundingClientRect();
          return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        });
        if (target) {
          const targetLi = target.parentElement;
          const before = [...list.children].indexOf(targetLi) < [...list.children].indexOf(li);
          targetLi[before ? "before" : "after"](li);
        }
        button.style.transform = "";
        const now = button.getBoundingClientRect();
        button.style.transform = `translate(${e.clientX - grab.x - now.left}px, ${e.clientY - grab.y - now.top}px)`;
      };
      const end = () => {
        button.removeEventListener("pointermove", move);
        button.removeEventListener("pointerup", end);
        button.removeEventListener("pointercancel", end);
        if (!dragging) return;
        button.classList.remove("dragging");
        button.style.transform = "";
        // The click that ends a drag is not an edit.
        button.addEventListener("click", (e) => e.stopImmediatePropagation(), { capture: true, once: true });
        saveOrder([...list.querySelectorAll("[data-provider]")].map((item) => item.dataset.provider));
      };
      button.addEventListener("pointermove", move);
      button.addEventListener("pointerup", end);
      button.addEventListener("pointercancel", end);
    });
  }

  function reorder(compare) {
    providers = [...providers].sort(compare);
    draw();
    saveOrder(providers.map((provider) => provider.id));
  }

  view.oncontextmenu = (event) => {
    if (event.target.closest(".finder-item")) return;
    event.preventDefault();
    openMenu({
      host: desktop(),
      at: { x: event.clientX, y: event.clientY },
      items: [
        {
          label: "Sort Alphabetically",
          action: () => reorder((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })),
        },
        {
          // Online providers move first; within each group the current order stays (the sort is stable).
          label: "Sort by Online",
          action: () => reorder((a, b) => Number(Boolean(status[b.id]?.online)) - Number(Boolean(status[a.id]?.online))),
        },
      ],
    });
  };

  document.addEventListener("providers-changed", refresh);
  const stop = () => {
    clearTimeout(timer);
    document.removeEventListener("providers-changed", refresh);
    view.oncontextmenu = null;
  };
  refresh().catch((error) => console.warn("LittleWhale: could not load the providers.", error));
  return stop;
}

/** The picker: a search box, then Custom Provider first and every supported provider in alphabetical order. */
function openPicker() {
  const win = openWindow({ id: "add-provider", title: "Add Provider", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  body.classList.add("provider-picker");
  const search = document.createElement("input");
  search.type = "search";
  search.className = "provider-search";
  search.placeholder = "Search providers";
  search.setAttribute("aria-label", "Search providers");
  search.autocomplete = "off";
  search.spellcheck = false;
  const grid = document.createElement("ul");
  grid.className = "finder-items";
  const kinds = [
    { id: CUSTOM, name: "Custom Provider" },
    ...[...PROVIDERS].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })),
  ];
  const pick = (kind) => {
    body.classList.remove("provider-picker");
    setWindowTitle(win, kind.name);
    showForm(win, { kind: kind.id, name: kind.name, baseURL: kind.baseURL ?? "", api: "openai" });
  };
  for (const kind of kinds) {
    const li = iconItem({ label: kind.name, svg: tileSvg({ kind: kind.id, name: kind.name }) });
    li.dataset.name = kind.name.toLowerCase();
    onOpen(li.firstChild, () => pick(kind));
    grid.append(li);
  }
  const empty = document.createElement("p");
  empty.className = "finder-empty";
  empty.textContent = "No provider matches.";
  empty.hidden = true;
  search.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    let shown = 0;
    for (const li of grid.children) {
      li.hidden = !li.dataset.name.includes(query);
      if (!li.hidden) shown++;
    }
    empty.hidden = shown > 0;
  });
  // Enter in the search box picks the first provider that matches.
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const first = [...grid.children].find((li) => !li.hidden);
    if (first) first.firstChild.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  body.append(search, empty, grid);
  search.focus();
}

function openEditor(provider) {
  const win = openWindow({ id: `provider-${provider.id}`, title: provider.name, host: desktop() });
  if (!win.querySelector(".window-body").childElementCount) showForm(win, provider);
}

/** Show a provider's form in a window; closing the window saves it, as a new provider when it has no id. */
function showForm(win, provider) {
  const body = win.querySelector(".window-body");
  const entry = catalogEntry(provider.kind);
  body.innerHTML = "";
  body.classList.add("provider-form-body");
  const form = document.createElement("form");
  form.className = "provider-form";
  form.innerHTML = `
    <div class="provider-form-head"></div>
    <label><span>Name</span><input name="name" autocomplete="off" maxlength="80"></label>
    ${
      provider.kind === CUSTOM
        ? `<label><span>Protocol</span><select name="api">${CUSTOM_APIS.map((api) => `<option value="${api.id}">${api.label}</option>`).join("")}</select></label>`
        : ""
    }
    <label><span>Base URL</span><input name="baseURL" type="url" autocomplete="off" spellcheck="false"></label>
    <label><span>API key</span><input name="apiKey" type="password" autocomplete="off" spellcheck="false"></label>
    <p class="provider-form-note"></p>
    <div class="provider-form-buttons">
      <button type="button" class="form-button" data-action="delete">Delete</button>
      <button type="submit" class="form-button primary">Confirm</button>
    </div>`;
  const head = form.querySelector(".provider-form-head");
  head.innerHTML = tileSvg(provider);
  form.elements.name.value = provider.name;
  form.elements.baseURL.value = provider.baseURL ?? "";
  form.elements.baseURL.placeholder = entry?.baseURL ?? "https://…";
  if (form.elements.api) form.elements.api.value = provider.api ?? "openai";
  form.elements.apiKey.placeholder = provider.hasApiKey ? "Saved; type a new key to replace it" : "";
  const note = form.querySelector(".provider-form-note");
  if (entry?.keyEnv) note.textContent = `Without a key, ${entry.keyEnv} from the server's environment is used.`;
  else note.remove();
  body.append(form);
  form.elements.name.focus();

  const save = async () => {
    const fields = {
      kind: provider.kind,
      name: form.elements.name.value,
      baseURL: form.elements.baseURL.value,
      apiKey: form.elements.apiKey.value,
      api: form.elements.api?.value,
    };
    try {
      if (provider.id) await request("PUT", `/api/providers/${provider.id}`, fields);
      else await request("POST", "/api/providers", fields);
    } catch (error) {
      // A malformed base URL is dropped rather than losing the provider.
      if (!fields.baseURL) throw error;
      fields.baseURL = "";
      if (provider.id) await request("PUT", `/api/providers/${provider.id}`, fields);
      else await request("POST", "/api/providers", fields);
    }
    document.dispatchEvent(new Event("providers-changed"));
  };
  const saveQuietly = () => save().catch((error) => console.warn("LittleWhale: could not save the provider.", error));
  // Confirm and the close button both save; Delete removes the provider, or drops a new one unsaved.
  setWindowCloseHandler(win, saveQuietly);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    closeWindow(win.dataset.windowId);
  });
  form.querySelector('[data-action="delete"]').addEventListener("click", async () => {
    setWindowCloseHandler(win, null);
    closeWindow(win.dataset.windowId);
    if (!provider.id) return;
    try {
      await request("DELETE", `/api/providers/${provider.id}`);
    } catch (error) {
      console.warn("LittleWhale: could not delete the provider.", error);
    }
    document.dispatchEvent(new Event("providers-changed"));
  });
}

/** A click selects an icon within its grid; a double click or Enter opens it. */
// Why a provider is offline, after "Offline" in its tooltip; see `reason` in web/model-listing.mjs.
const OFFLINE_REASONS = {
  unchecked: ": LittleWhale cannot check this provider yet",
  "no-key": ": no API key",
  "no-url": ": no base URL",
  "key-rejected": ": the provider rejected the API key",
  unreachable: ": could not reach the provider",
};

function offlineReason(reason) {
  if (reason?.startsWith("http-")) return `: the provider answered HTTP ${reason.slice(5)}`;
  return OFFLINE_REASONS[reason] ?? "";
}

/**
 * Show a provider's status: a green or gray dot, Online or Offline on hover, and, when online, a badge with the
 * number of models it lists. `state` is undefined before the first check; `online` is null for a provider
 * LittleWhale cannot check.
 * @param {{ online: boolean | null, models: number | null } | undefined} state
 */
function showStatus(button, state) {
  const online = state?.online;
  button.dataset.status = state === undefined ? "checking" : online ? "online" : "offline";
  button.title = state === undefined ? "Checking…" : online ? "Online" : `Offline${offlineReason(state.reason)}`;
  const badge = button.querySelector(".model-count");
  const models = online ? state.models : null;
  badge.hidden = !Number.isInteger(models);
  badge.textContent = models > 999 ? "999+" : String(models ?? "");
  if (!badge.hidden) button.title += ` · ${models} ${models === 1 ? "model" : "models"}`;
}

function plusSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <path d="${PLUS}" transform="translate(5 5)" fill="#3B21A0" stroke="#7A63D0"/>
    <path d="M37 6l5 5M54 23l5 5M54 37l5 5M37 54l5 5M23 54l5 5M6 37l5 5" stroke="#7A63D0"/>
    <path d="${PLUS}" fill="url(#lw-face)" stroke="#F0ECFC"/></svg>`;
}

/**
 * A provider's icon: an extruded server rack with its initials, or brackets for a custom provider, on top.
 * Each unit has two lights, green or red, that pulse softly, each at its own pace.
 */
function tileSvg({ kind, name }) {
  const mark = kind === CUSTOM ? "{ }" : initials(name);
  const text = document.createElement("span");
  text.textContent = mark;
  const units = RACK_UNITS.map((y) => {
    const leds = [36, 40].map((x) => {
      const color = Math.random() < 0.7 ? LED_GREEN : LED_RED;
      const duration = (1.4 + Math.random() * 2.6).toFixed(2);
      const delay = (-Math.random() * 4).toFixed(2);
      return `<circle class="rack-led" cx="${x}" cy="${y + 4}" r="1.6" fill="${color}" style="animation-duration:${duration}s;animation-delay:${delay}s"/>`;
    });
    return `<rect x="14" y="${y}" width="30" height="8" rx="1" fill="#3B21A0" stroke="none"/>
      <path d="M17 ${y + 3}h11M17 ${y + 5}h11" stroke="#7A63D0" stroke-width="1"/>${leds.join("")}`;
  });
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <path d="${RACK}" transform="translate(5 5)" fill="#3B21A0" stroke="#7A63D0"/>
    <path d="M44 4l5 5M48 54l5 5M14 54l5 5" stroke="#7A63D0"/>
    <path d="${RACK}" fill="url(#lw-face)" stroke="#F0ECFC"/>
    <text x="29" y="13" text-anchor="middle" dominant-baseline="central" font-size="${mark.length > 2 ? 9 : 10}" font-weight="700" fill="#3B21A0" stroke="none">${text.innerHTML}</text>
    ${units.join("")}</svg>`;
}

/** Two letters for a name: the first letter, then the next capital or the next word's first letter. */
function initials(name) {
  const words = name.split(/[\s.]+/).filter(Boolean);
  const first = words[0]?.[0] ?? "?";
  const capital = words[0]?.slice(1).match(/[A-Z]/)?.[0];
  const second = capital ?? words[1]?.[0] ?? "";
  return `${first.toUpperCase()}${second.toUpperCase()}`;
}

async function request(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    keepalive: method !== "GET",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
