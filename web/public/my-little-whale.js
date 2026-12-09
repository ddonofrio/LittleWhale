import { renderAgents } from "/agents.js";
import { renderHarnesses } from "/harnesses.js";
import { renderModels } from "/models.js";
import { renderPrompts } from "/prompts.js";
import { renderTools } from "/tools.js";
import { renderProviders } from "/providers.js";
import { renderSwarms } from "/swarms.js";
import { renderWorkflows } from "/workflows.js";
import { renderRuns } from "/runs.js";

// The My Little Whale window: a sidebar of locations, like the macOS Finder's, beside the selected location's view.
// A location's `label` names it in the sidebar, and its `title`, when it has one, heads its view instead.
const LOCATIONS = [
  {
    id: "providers",
    label: "Providers",
    title: "Inference Providers",
    icon: "cloud",
    description: "These are the inference providers you can use with your agents.",
    view: renderProviders,
  },
  {
    id: "models",
    label: "Models",
    icon: "cube",
    description: "The models your configured inference providers serve.",
    view: renderModels,
  },
  {
    id: "prompts",
    label: "Prompts",
    icon: "prompt",
    description: "The prompts your agents can use. Vendor holds the prompts of DeepSeek Harness, Kilo, and Unsloth Studio, for reference.",
    view: renderPrompts,
  },
  {
    id: "tools",
    label: "Tools",
    icon: "wrench",
    description: "The tools you can give your agents. Vendor holds the tools of DeepSeek Harness, Kilo, and Unsloth Studio, for reference.",
    view: renderTools,
  },
  {
    id: "agents",
    label: "Agents",
    icon: "agent",
    description: "Your agents: each is one or more models, one or more prompts, and the tools it may use.",
    view: renderAgents,
  },
  {
    id: "swarms",
    label: "Swarms",
    icon: "swarm",
    description: "Your swarms: each is one or more agents and what they may do together.",
    view: renderSwarms,
  },
  {
    id: "harnesses",
    label: "Harnesses",
    icon: "harness",
    description: "Your harnesses: each runs one or more swarms, enforces what they allow, and adds options of its own and how each agent's context is compacted.",
    view: renderHarnesses,
  },
  {
    id: "workflows",
    label: "Workflows",
    icon: "flow",
    description: "Your workflows: each is a canvas of ready swarms and the user, joined by arrows.",
    view: renderWorkflows,
  },
  {
    id: "runs",
    label: "Runs",
    icon: "play",
    description: "Your workflows, ready to run. Opening one shows its run: where it logs, where its agents work, and Launch, Pause, Restart, View, and Stop.",
    view: renderRuns,
  },
  { id: "logs", label: "Logs", icon: "log" },
];

// 16×16 line icons, drawn with currentColor.
const ICONS = {
  cloud: '<path d="M4.5 12.5h7.25a2.75 2.75 0 0 0 .3-5.48A4 4 0 0 0 4.3 6.2 3.15 3.15 0 0 0 4.5 12.5Z"/>',
  cube: '<path d="M8 1.75 13.75 5v6L8 14.25 2.25 11V5Z"/><path d="M2.25 5 8 8.25 13.75 5M8 8.25v6"/>',
  prompt: '<path d="M2.5 3.25h11v7.5H7l-3 2.5v-2.5H2.5Z"/><path d="M5 6.25h6M5 8.25h4"/>',
  wrench:
    '<path d="M9.6 2.1a3.25 3.25 0 0 0-3.2 4.35L2.2 10.65a1.3 1.3 0 0 0 1.85 1.85l4.2-4.2A3.25 3.25 0 0 0 12.6 5l-1.95 1.2-1.6-.45-.45-1.6Z"/>',
  log: '<path d="M4.5 1.75h5.25l2.75 2.75v9.75h-8Z"/><path d="M9.75 1.75V4.5h2.75M6.5 7.5h3.5M6.5 9.5h3.5M6.5 11.5h2"/>',
  agent:
    '<rect x="3" y="5" width="10" height="8" rx="1"/><path d="M8 5V2.5"/><circle cx="8" cy="2" r=".6"/><path d="M6 8.5v1M10 8.5v1M1.5 8v2.5M14.5 8v2.5"/>',
  // Two open hands holding the letters "IA".
  harness:
    '<path d="M5.75 1.5v4.25M7.75 5.75l1.6-4.25 1.6 4.25M8.3 4.4h2.1"/><path d="M3.4 13 1.5 9.4a1.2 1.2 0 0 1 2.15-1.05L4.75 11l.85-1.2a.8.8 0 0 1 1.35.85L5.9 13M2.9 14.75h3.5"/><path d="M12.6 13l1.9-3.6a1.2 1.2 0 0 0-2.15-1.05L11.25 11l-.85-1.2a.8.8 0 0 0-1.35.85L10.1 13M13.1 14.75H9.6"/>',
  swarm:
    '<circle cx="8" cy="3.25" r="1.5"/><circle cx="3.25" cy="8" r="1.5"/><circle cx="12.75" cy="8" r="1.5"/><circle cx="5.25" cy="12.75" r="1.5"/><circle cx="10.75" cy="12.75" r="1.5"/><path d="M6.75 4.25 4.4 6.9M9.25 4.25l2.35 2.65M4 9.35l.65 2.05M12 9.35l-.65 2.05M6.75 12.75h2.5"/>',
  play: '<circle cx="8" cy="8" r="6.25"/><path d="M6.5 5.25v5.5L10.75 8Z"/>',
  flow: '<rect x="1.75" y="2" width="4.5" height="3.5" rx=".5"/><rect x="9.75" y="10.5" width="4.5" height="3.5" rx=".5"/><path d="M4 5.5v3.25a1.5 1.5 0 0 0 1.5 1.5h2.25M7.75 8.25l2 2-2 2"/>',
};

/** Fill a window body with the sidebar and the view; a body already filled is left as it is. */
export function renderMyLittleWhale(body) {
  if (body.childElementCount) return;
  body.classList.add("finder");
  body.innerHTML = `
    <nav class="sidebar" aria-label="Sidebar">
      <section class="sidebar-section">
        <button class="sidebar-heading" type="button" aria-expanded="true">
          <span>Locations</span>
          <span class="sidebar-chevron" aria-hidden="true"></span>
        </button>
        <ul class="sidebar-list"></ul>
      </section>
    </nav>
    <div class="finder-view">
      <h3 class="finder-title"></h3>
      <p class="finder-empty"></p>
      <ul class="finder-items"></ul>
    </div>`;

  const heading = body.querySelector(".sidebar-heading");
  const list = body.querySelector(".sidebar-list");
  const title = body.querySelector(".finder-title");
  const empty = body.querySelector(".finder-empty");
  const items = body.querySelector(".finder-items");
  const view = body.querySelector(".finder-view");
  let stopView = null;

  for (const location of LOCATIONS) {
    const li = document.createElement("li");
    const item = document.createElement("button");
    item.type = "button";
    item.className = "sidebar-item";
    item.dataset.location = location.id;
    item.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${ICONS[location.icon]}</svg><span></span>`;
    item.querySelector("span").textContent = location.label;
    item.addEventListener("click", () => select(location));
    li.append(item);
    list.append(li);
  }

  heading.addEventListener("click", () => {
    const open = heading.getAttribute("aria-expanded") !== "true";
    heading.setAttribute("aria-expanded", String(open));
    list.hidden = !open;
  });

  list.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...list.querySelectorAll(".sidebar-item")];
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = items[(items.indexOf(document.activeElement) + step + items.length) % items.length];
    next.focus();
    next.click();
  });

  function select(location) {
    for (const item of list.querySelectorAll(".sidebar-item")) {
      const selected = item.dataset.location === location.id;
      item.classList.toggle("selected", selected);
      if (selected) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
    title.textContent = location.title ?? location.label;
    empty.textContent = location.description ?? "Nothing here yet.";
    stopView?.();
    stopView = null;
    items.replaceChildren();
    view.oncontextmenu = null;
    if (location.view) stopView = location.view(items, view);
  }

  // Another window can show a location: `body.showLocation("workflows")`.
  body.showLocation = (id) => {
    const location = LOCATIONS.find((item) => item.id === id);
    if (location) select(location);
  };
  select(LOCATIONS[0]);
}
