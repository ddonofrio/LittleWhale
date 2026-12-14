import { renderAgents } from "/agents.js";
import { renderBoards } from "/boards.js";
import { renderHarnesses } from "/harnesses.js";
import { MODEL_GLYPH, renderModels } from "/models.js";
import { renderPrompts } from "/prompts.js";
import { renderTools } from "/tools.js";
import { renderProviders } from "/providers.js";
import { renderSwarms } from "/swarms.js";
import { renderTrainings } from "/trainings.js";
import { renderWorkflows } from "/workflows.js";
import { renderRuns } from "/runs.js";
import { renderSchedules } from "/schedules.js";
import { renderWorkspace } from "/workspace.js";
import { setupWorkspaceSidebar } from "/workspace-sidebar.js";
import { setWindowCloseHandler } from "/window.js";

// The My Little Whale window: a sidebar of locations, like the macOS Finder's, beside the selected location's view.
// A location's `label` names it in the sidebar, and its `title`, when it has one, heads its view instead.
const LOCATIONS = [
  { id: "workspace", label: "Workspace", icon: "home", view: renderWorkspace },
  {
    id: "providers",
    label: "Providers",
    title: "Inference Providers",
    icon: "cloud",
    description: "Connect the services that supply models to your agents.",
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
    description: "Browse LittleWhale prompts and reference prompts from vendored projects.",
    view: renderPrompts,
  },
  {
    id: "tools",
    label: "Tools",
    icon: "wrench",
    description: "Browse the tools available to agents and reference tools from vendored projects.",
    view: renderTools,
  },
  {
    id: "agents",
    label: "Agents",
    icon: "agent",
    description: "Give each agent its models, prompts, and tools.",
    view: renderAgents,
  },
  {
    id: "swarms",
    label: "Swarms",
    icon: "swarm",
    description: "Group agents and define how they work together.",
    view: renderSwarms,
  },
  {
    id: "harnesses",
    label: "Harnesses",
    icon: "harness",
    description: "Start from an engine preset and configure how swarms run, which actions they allow, and how they manage context.",
    view: renderHarnesses,
  },
  {
    id: "workflows",
    label: "Workflows",
    icon: "flow",
    description: "Connect harnesses and user turns on a canvas.",
    view: renderWorkflows,
  },
  {
    id: "kanban",
    label: "Kanban",
    icon: "kanban",
    description: "Boards where teams take tickets column by column, and you approve what they built.",
    view: renderBoards,
  },
  {
    id: "training",
    label: "Agent training",
    icon: "dumbbell",
    description: "Train an agent of a workflow for a model: a strong model shows the work, and the agent is adjusted around your model until it comes near.",
    view: renderTrainings,
  },
  {
    id: "runs",
    label: "Runs",
    icon: "play",
    description: "Choose a workflow to launch a run or follow one in progress.",
    view: renderRuns,
  },
  {
    id: "schedules",
    label: "Schedules",
    icon: "clock",
    description: "Review the tasks your agents have scheduled.",
    view: renderSchedules,
  },
  { id: "logs", label: "Logs", icon: "log", description: "Open a run to read its journal and inspect its execution trace." },
];

// 16×16 line icons, drawn with currentColor.
const ICONS = {
  home: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M6 2.5v11M8.5 6h3M8.5 8.5h2"/>',
  cloud: '<path d="M4.5 12.5h7.25a2.75 2.75 0 0 0 .3-5.48A4 4 0 0 0 4.3 6.2 3.15 3.15 0 0 0 4.5 12.5Z"/>',
  cube: MODEL_GLYPH,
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
  clock: '<circle cx="8" cy="8" r="6.25"/><path d="M8 4.25V8l2.5 1.5"/>',
  kanban: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M6 2.5v11M10 2.5v11M3.5 5h1M7.5 5h1M11.5 5h1M3.5 7.5h1M7.5 7.5h1"/>',
  // Two weights on a bar.
  dumbbell: '<path d="M1.5 6.5v3M4 4.5v7M12 4.5v7M14.5 6.5v3M4 8h8"/>',
  flow: '<rect x="1.75" y="2" width="4.5" height="3.5" rx=".5"/><rect x="9.75" y="10.5" width="4.5" height="3.5" rx=".5"/><path d="M4 5.5v3.25a1.5 1.5 0 0 0 1.5 1.5h2.25M7.75 8.25l2 2-2 2"/>',
};

export function renderMyLittleWhale(body, initialLocation = "workspace") {
  if (body.childElementCount) return;
  body.classList.add("finder");
  body.innerHTML = `
    <button class="location-switcher" type="button" aria-expanded="false" aria-controls="workspace-navigation">Location <strong></strong></button>
    <nav id="workspace-navigation" class="sidebar" aria-label="Workspace navigation">
      <div class="sidebar-sections"></div>
      <p class="favorite-error" role="status" hidden></p>
    </nav>
    <section class="finder-view" aria-label="Current location"></section>`;

  const view = body.querySelector(".finder-view");
  let stopView;

  function select(location, itemId) {
    const id = location.id;
    if (view.dataset.location === id) return;
    stopView?.();
    view.dataset.location = id;
    view.scrollTop = 0;
    view.innerHTML = '<h3 class="finder-title"></h3><p class="finder-empty"></p><ul class="finder-items"></ul>';
    view.querySelector("h3").textContent = location.title ?? location.label;
    const description = view.querySelector("p");
    description.textContent = location.description ?? "";
    description.hidden = !location.description;
    stopView = location.view?.(view.querySelector("ul"), view, itemId);
    if (id === "logs") {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "form-button";
      link.textContent = "Open Runs";
      link.onclick = () => body.showLocation("runs");
      view.append(link);
    }
  }

  body.showLocation = setupWorkspaceSidebar(body, LOCATIONS, ICONS, select);
  setWindowCloseHandler(body.closest(".window"), () => stopView?.());
  body.showLocation(initialLocation);
}
