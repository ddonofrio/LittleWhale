// The Models view of My Little Whale: the models of every online provider, grouped by vendor (who made the model)
// or by provider (who serves it), as the selector at the top chooses. Every group starts folded; a search unfolds
// the groups with matches. Each row shows the model's name, context window, and output limit, then its input
// modalities, price, and release date, with the providers that serve it (by vendor) or its vendor and id there
// (by provider). A click on a row opens the model's sampling settings (model-settings.js).
import { openModelSettings } from "/model-settings.js";

const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const GROUPINGS = [
  { id: "vendor", label: "By vendor" },
  { id: "provider", label: "By provider" },
];
let grouping = "vendor"; // kept while the page is open, so coming back to Models keeps the choice

/** Fill the view with the model list; returns a function that removes it. */
export function renderModels(_items, view) {
  const root = document.createElement("div");
  root.className = "models";
  root.innerHTML = `
    <div class="models-toolbar">
      <div class="segmented" role="radiogroup" aria-label="Group models"></div>
      <input class="provider-search" type="search" placeholder="Search models" aria-label="Search models" autocomplete="off" spellcheck="false">
      <span class="models-summary"></span>
    </div>
    <div class="models-head" aria-hidden="true"><span>Model</span><span>Context</span><span>Output</span></div>
    <div class="models-groups"><p class="finder-empty">Loading models…</p></div>`;
  view.append(root);
  const selector = root.querySelector(".segmented");
  const search = root.querySelector(".provider-search");
  const summary = root.querySelector(".models-summary");
  const groups = root.querySelector(".models-groups");
  let vendors = null;
  const expanded = new Set(); // "<grouping>:<group>" for each group the user unfolded

  for (const option of GROUPINGS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "segment";
    button.setAttribute("role", "radio");
    button.dataset.grouping = option.id;
    button.textContent = option.label;
    button.addEventListener("click", () => {
      grouping = option.id;
      showGrouping();
      if (vendors) draw();
    });
    selector.append(button);
  }
  showGrouping();
  load();
  search.addEventListener("input", () => vendors && draw());
  // A model whose settings were saved or reset shows it without listing the models again.
  const settingsChanged = (event) => {
    for (const { models } of vendors ?? []) {
      for (const model of models) if (model.key === event.detail.key) model.customized = event.detail.customized;
    }
    if (vendors) draw();
  };
  document.addEventListener("model-settings-changed", settingsChanged);
  return () => {
    document.removeEventListener("model-settings-changed", settingsChanged);
    root.remove();
  };

  function showGrouping() {
    for (const button of selector.children) button.setAttribute("aria-checked", String(button.dataset.grouping === grouping));
  }

  async function load() {
    try {
      const response = await fetch("/api/models");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const answer = await response.json();
      const total = answer.vendors.reduce((sum, group) => sum + group.models.length, 0);
      summary.textContent = `${total} ${total === 1 ? "model" : "models"} from ${answer.online} of ${answer.providers} ${answer.providers === 1 ? "provider" : "providers"}`;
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
    const p = document.createElement("p");
    p.className = "finder-empty";
    p.textContent = text;
    groups.replaceChildren(p);
  }

  /**
   * The groups to show, as {title, entries}; an entry is a model, plus the one provider it is listed under when
   * grouped by provider.
   */
  function currentGroups() {
    if (grouping === "vendor") {
      return vendors.map(({ vendor, models }) => ({ title: vendor, entries: models.map((model) => ({ model })) }));
    }
    const byProvider = new Map();
    for (const { models } of vendors) {
      for (const model of models) {
        for (const provider of model.providers) {
          if (!byProvider.has(provider.id)) byProvider.set(provider.id, { title: provider.name, entries: [] });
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
    for (const { title, entries } of currentGroups()) {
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
      if (shown.length) sections.push(group(title, shown, Boolean(query)));
    }
    if (sections.length) groups.replaceChildren(...sections);
    else message("No model matches.");
  }

  /** A group's section: a heading that folds it, then one row per model. */
  function group(title, entries, searching) {
    const key = `${grouping}:${title}`;
    const open = searching || expanded.has(key);
    const section = document.createElement("section");
    section.className = "model-group";
    const heading = document.createElement("button");
    heading.type = "button";
    heading.className = "sidebar-heading model-vendor";
    heading.setAttribute("aria-expanded", String(open));
    heading.innerHTML = `<span class="model-vendor-name"></span><span class="model-vendor-count"></span><span class="sidebar-chevron" aria-hidden="true"></span>`;
    heading.querySelector(".model-vendor-name").textContent = title;
    heading.querySelector(".model-vendor-count").textContent = String(entries.length);
    heading.addEventListener("click", () => {
      if (expanded.has(key)) expanded.delete(key);
      else expanded.add(key);
      draw();
    });
    const rows = document.createElement("div");
    rows.className = "model-rows";
    rows.hidden = !open;
    if (open) rows.append(...entries.map(({ model, provider }) => row(model, provider)));
    section.append(heading, rows);
    return section;
  }
}

/** A model's row; under a provider it shows that provider's id and price, otherwise every provider serving it. */
function row(model, provider) {
  const el = document.createElement("div");
  el.className = "model-row";
  el.tabIndex = 0;
  // A click (or Enter) opens the model's settings; the second click of a double click is ignored.
  el.addEventListener("click", (event) => {
    if (event.detail <= 1) openModelSettings(model);
  });
  el.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    openModelSettings(model);
  });
  if (model.description) el.title = model.description;
  const name = document.createElement("span");
  name.className = "model-name";
  name.textContent = model.name;
  const context = cell(tokens(model.contextWindow), "model-num");
  const output = cell(tokens(model.maxOutput), "model-num");
  const meta = document.createElement("div");
  meta.className = "model-meta";
  const facts = [];
  if (provider) facts.push(model.vendor);
  if (model.input) facts.push(model.input.join(" + "));
  const price = provider ? provider.price : model.price;
  if (price) facts.push(priceText(price));
  if (model.created) facts.push(`released ${model.created}`);
  if (model.customized) facts.push("custom sampling");
  for (const fact of facts) meta.append(cell(fact, "model-fact"));
  if (provider) {
    meta.append(cell(provider.modelId, "model-id"));
  } else {
    const via = cell("", "model-via");
    via.append("via ");
    [...model.providers].sort((a, b) => byName(a.name, b.name)).forEach((serving, i) => {
      if (i) via.append(", ");
      via.append(serving.name, " ");
      via.append(cell(serving.modelId, "model-id"));
    });
    meta.append(via);
  }
  el.append(name, context, output, meta);
  return el;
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
