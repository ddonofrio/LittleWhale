// The Models view lists vendors or providers as folders. Opening a model shows its sampling settings.
import { folderSvg } from "/library-view.js";
import { openModelSettings } from "/model-settings.js";

export const MODEL_GLYPH = '<path d="M8 1.75 13.75 5v6L8 14.25 2.25 11V5Z"/><path d="M2.25 5 8 8.25 13.75 5M8 8.25v6"/>';
const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const modelCount = (n) => `${n} ${n === 1 ? "model" : "models"}`;
let grouping = "vendor"; // kept while the page is open, so coming back to Models keeps the choice

export function renderModels(items) {
  const root = document.createElement("div");
  root.className = "models";
  root.innerHTML = `
    <div class="models-toolbar">
      <div class="models-grouping" role="radiogroup" aria-label="Group models">
        <label><input type="radio" name="model-grouping" value="vendor"><span>By vendor</span></label>
        <label><input type="radio" name="model-grouping" value="provider"><span>By provider</span></label>
      </div>
      <input class="provider-search" type="search" placeholder="Search models" aria-label="Search models" autocomplete="off" spellcheck="false">
    </div>
    <div class="models-scroll">
      <div class="models-head" aria-hidden="true"><span>Name</span><span>Details</span><span>Context</span><span>Output</span></div>
      <ul class="models-groups" aria-label="Model folders"></ul>
      <p class="models-message finder-empty" role="status">Loading models…</p>
    </div>
    <div class="models-summary" role="status"><span class="models-total"></span><span class="models-online"></span></div>`;
  items.replaceWith(root);
  const selector = root.querySelector(".models-grouping");
  const search = root.querySelector(".provider-search");
  const total = root.querySelector(".models-total");
  const groups = root.querySelector(".models-groups");
  const notice = root.querySelector(".models-message");
  const scroll = root.querySelector(".models-scroll");
  let vendors = null;
  let totalModels = 0;
  const expanded = new Set(); // "<grouping>:<group>" for each group the user unfolded

  selector.querySelector(`input[value="${grouping}"]`).checked = true;
  selector.addEventListener("change", (event) => {
    grouping = event.target.value;
    refresh();
  });
  search.addEventListener("input", refresh);
  load();
  // A model whose settings were saved or reset shows it without listing the models again.
  const settingsChanged = ({ detail: { key, customized } }) => {
    for (const { models } of vendors ?? []) {
      for (const model of models) if (model.key === key) model.customized = customized;
    }
    for (const marker of groups.querySelectorAll(`[data-model-key="${CSS.escape(key)}"]`)) {
      marker.hidden = !customized;
    }
  };
  document.addEventListener("model-settings-changed", settingsChanged);
  return () => {
    document.removeEventListener("model-settings-changed", settingsChanged);
    root.remove();
  };

  function refresh() {
    scroll.scrollTop = 0;
    if (vendors) draw();
  }

  async function load() {
    try {
      const response = await fetch("/api/models");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const answer = await response.json();
      totalModels = answer.vendors.reduce((sum, group) => sum + group.models.length, 0);
      total.textContent = modelCount(totalModels);
      root.querySelector(".models-online").textContent = `${answer.online} of ${answer.providers} ${answer.providers === 1 ? "provider" : "providers"} online`;
      if (!answer.online) {
        message(answer.providers ? "No provider is online. Check their keys in Providers." : "No provider is configured yet. Add one in Providers.");
        return;
      }
      vendors = answer.vendors;
      draw();
    } catch (error) {
      console.warn("LittleWhale: could not load the models.", error);
      message("Could not load the models.");
    }
  }

  function message(text) {
    notice.textContent = text;
    notice.hidden = !text;
  }

  function currentGroups() {
    if (grouping === "vendor") {
      return vendors.map(({ vendor, models }) => ({ id: vendor, title: vendor, entries: models.map((model) => ({ model })) }));
    }
    const byProvider = new Map();
    for (const { models } of vendors) {
      for (const model of models) {
        for (const provider of model.providers) {
          if (!byProvider.has(provider.id)) byProvider.set(provider.id, { id: provider.id, title: provider.name, entries: [] });
          byProvider.get(provider.id).entries.push({ model, provider });
        }
      }
    }
    const providerGroups = [...byProvider.values()].sort((a, b) => byName(a.title, b.title));
    for (const { entries } of providerGroups) entries.sort((a, b) => byName(a.model.name, b.model.name));
    return providerGroups;
  }

  function draw() {
    const query = search.value.trim().toLowerCase();
    const sections = [];
    const matches = new Set();
    for (const { id, title, entries } of currentGroups()) {
      const shown = query
        ? entries.filter(({ model, provider }) =>
            [
              title,
              model.vendor,
              model.name,
              ...(provider ? [provider.modelId] : model.providers.map((p) => p.modelId)),
            ].some((text) => text.toLowerCase().includes(query)),
          )
        : entries;
      if (!shown.length) continue;
      if (query) {
        for (const { model } of shown) matches.add(model.key);
      }
      sections.push(group(`${grouping}:${id}`, title, shown, Boolean(query)));
    }
    groups.replaceChildren(...sections);
    total.textContent = query ? `${matches.size} of ${modelCount(totalModels)}` : modelCount(totalModels);
    message(sections.length ? "" : query ? "No model matches." : "The online providers list no models.");
  }

  function group(key, title, entries, searching) {
    const section = document.createElement("li");
    section.className = "model-group";
    const heading = document.createElement("button");
    heading.type = "button";
    heading.className = "model-folder";
    heading.innerHTML = `<span class="model-folder-label">${folderSvg("currentColor")}<span></span></span>`;
    heading.querySelector(".model-folder-label > span").textContent = title;
    heading.append(cell(modelCount(entries.length), "model-folder-count"));
    const rows = document.createElement("ul");
    rows.className = "model-rows";
    rows.setAttribute("aria-label", title);
    function setOpen(open) {
      heading.setAttribute("aria-expanded", String(open));
      rows.hidden = !open;
      if (open && !rows.childElementCount) rows.append(...entries.map(({ model, provider }) => row(model, provider)));
    }
    setOpen(searching || expanded.has(key));
    heading.addEventListener("click", () => {
      const open = rows.hidden;
      if (!searching) {
        if (open) expanded.add(key);
        else expanded.delete(key);
      }
      setOpen(open);
    });
    section.append(heading, rows);
    return section;
  }
}

/** A provider folder shows that provider's ID and price. A vendor folder lists all the model's providers. */
function row(model, provider) {
  const item = document.createElement("li");
  const el = document.createElement("button");
  el.type = "button";
  el.className = "model-row";
  el.addEventListener("click", (event) => {
    if (event.detail <= 1) openModelSettings(model);
  });
  if (model.description) el.title = model.description;
  const file = cell("", "model-file");
  file.innerHTML = `<svg class="location-icon" viewBox="0 0 16 16" aria-hidden="true">${MODEL_GLYPH}</svg>`;
  const label = document.createElement("span");
  label.append(cell(model.name, "model-name"));
  const facts = [];
  if (model.input) facts.push(model.input.join(" + "));
  const price = provider ? provider.price : model.price;
  if (price) facts.push(priceText(price));
  if (model.created) facts.push(`released ${model.created}`);
  const meta = cell(facts.join(" · "), "model-meta");
  const custom = document.createElement("span");
  custom.textContent = facts.length ? " · custom sampling" : "custom sampling";
  custom.dataset.modelKey = model.key;
  custom.hidden = !model.customized;
  meta.append(custom);
  label.append(meta);
  file.append(label);
  const sources = cell("", "model-sources");
  for (const serving of provider ? [provider] : [...model.providers].sort((a, b) => byName(a.name, b.name))) {
    const source = cell("", "model-source");
    source.append(provider ? model.vendor : serving.name, " ", cell(serving.modelId, "model-id"));
    sources.append(source);
  }
  const limits = cell("", "model-limits");
  limits.append(limit("Context", model.contextWindow), limit("Output", model.maxOutput));
  el.append(file, sources, limits);
  item.append(el);
  return item;
}

function limit(label, value) {
  const field = cell("", "model-num");
  field.append(cell(`${label} `, "model-limit-label"), tokens(value));
  return field;
}

function cell(text, className) {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = text;
  return span;
}

/** 131072 → "131K", 1048576 → "1M"; "—" when unknown. */
function tokens(n) {
  if (!n) return "—";
  if (n >= 1e6) return `${Number((n / 1e6).toFixed(1))}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

function priceText({ input, output }) {
  if (!input && !output) return "free";
  const dollars = (n) => `$${n >= 1 ? n.toFixed(2) : Number(n.toFixed(3))}`;
  return `${dollars(input)} in · ${dollars(output)} out per 1M`;
}
