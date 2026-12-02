// A model's sampling settings, in their own window: temperature, top P, top K, min P, and presence penalty.
// Each starts at Unsloth Studio's recommendation for the model (resolved by the server, see web/unsloth-sampling.mjs);
// the window calls it the default. What the user changes is saved over it. Confirm and the close button save;
// Reset to Default goes back to the default values. The window opens just tall enough for its form.
import { closeWindow, openWindow, setWindowCloseHandler } from "/window.js";

const desktop = () => document.getElementById("desktop");

/** Open the settings window of a model from GET /api/models. */
export async function openModelSettings(model) {
  const win = openWindow({ id: `model-settings-${model.key}`, title: model.name, host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  body.classList.add("provider-form-body");
  body.innerHTML = `<p class="finder-empty">Loading settings…</p>`;

  const query = new URLSearchParams({ key: model.key });
  for (const provider of model.providers) query.append("id", provider.modelId);
  let answer;
  try {
    const response = await fetch(`/api/models/settings?${query}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    answer = await response.json();
  } catch (error) {
    console.warn("LittleWhale: could not load the model settings.", error);
    body.querySelector(".finder-empty").textContent = "Could not load the settings.";
    return;
  }
  showForm(win, model, answer);
}

function showForm(win, model, { fields, defaults, source, saved }) {
  const body = win.querySelector(".window-body");
  const form = document.createElement("form");
  form.className = "provider-form model-settings";
  form.innerHTML = `
    <div class="model-settings-head">
      <h3 class="finder-title"></h3>
      <p class="model-settings-vendor"></p>
      <p class="provider-form-note model-settings-source"></p>
    </div>
    <div class="model-settings-fields"></div>
    <div class="provider-form-buttons">
      <button type="button" class="form-button" data-action="reset">Reset to Default</button>
      <button type="submit" class="form-button primary">Confirm</button>
    </div>`;
  form.querySelector(".finder-title").textContent = model.name;
  form.querySelector(".model-settings-vendor").textContent = `${model.vendor} · ${model.providers.map((p) => p.modelId).join(", ")}`;
  form.querySelector(".model-settings-source").textContent = sourceText(source);

  const grid = form.querySelector(".model-settings-fields");
  const inputs = new Map();
  for (const field of fields) {
    const label = document.createElement("label");
    label.className = "model-setting";
    label.innerHTML = `<span class="model-setting-name"></span><input type="number" inputmode="decimal"><span class="model-setting-default"></span>`;
    label.querySelector(".model-setting-name").textContent = field.label;
    const input = label.querySelector("input");
    Object.assign(input, { name: field.key, min: field.min, max: field.max, step: field.step });
    input.value = String(saved?.[field.key] ?? defaults[field.key]);
    label.querySelector(".model-setting-default").textContent = `Default: ${defaults[field.key]}`;
    input.addEventListener("input", () => mark(field));
    inputs.set(field.key, input);
    grid.append(label);
  }
  for (const field of fields) mark(field);

  /** A field whose value differs from the default is highlighted. */
  function mark(field) {
    const value = valueOf(field);
    inputs.get(field.key).closest(".model-setting").classList.toggle("changed", value !== null && value !== defaults[field.key]);
  }

  function valueOf(field) {
    const n = Number(inputs.get(field.key).value);
    if (inputs.get(field.key).value.trim() === "" || !Number.isFinite(n) || n < field.min || n > field.max) return null;
    return field.integer ? Math.round(n) : n;
  }

  // Only values that differ from Unsloth's are saved, so a later Unsloth update still reaches the rest.
  const save = async () => {
    const values = {};
    for (const field of fields) {
      const value = valueOf(field);
      if (value !== null && value !== defaults[field.key]) values[field.key] = value;
    }
    const response = await fetch("/api/models/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: model.key, values }),
      keepalive: true,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    document.dispatchEvent(new CustomEvent("model-settings-changed", { detail: { key: model.key, customized: Object.keys(values).length > 0 } }));
  };
  setWindowCloseHandler(win, () => save().catch((error) => console.warn("LittleWhale: could not save the model settings.", error)));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    closeWindow(win.dataset.windowId);
  });
  form.querySelector('[data-action="reset"]').addEventListener("click", () => {
    for (const field of fields) {
      inputs.get(field.key).value = String(defaults[field.key]);
      mark(field);
    }
  });

  body.replaceChildren(form);
  fitHeight(win, body);
  inputs.get("temperature")?.focus();
}

function sourceText(source) {
  if (source.kind === "model") return "Defaults recommended for this model.";
  if (source.kind === "family") return `Defaults recommended for the ${source.family} family.`;
  return "General defaults; there is no recommendation for this model.";
}

/**
 * Size the window to its content, so the space below the form matches the space above it; the window can still
 * be resized afterward. It never grows past the bottom of the desktop.
 */
function fitHeight(win, body) {
  const padding = parseFloat(getComputedStyle(body).paddingTop) + parseFloat(getComputedStyle(body).paddingBottom);
  const content = body.firstElementChild.offsetHeight + padding;
  const chrome = win.offsetHeight - body.offsetHeight; // the bar and the frame's border
  const room = desktop().clientHeight - win.offsetTop;
  win.style.height = `${Math.ceil(Math.min(content + chrome, room))}px`;
}
