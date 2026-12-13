// The workspace brings the wizard, the Self-Improvement board, workflows, recent runs, and scheduled tasks together.
import { request } from "/api.js";
import { userRuns } from "/run.js";
import { openRunView, runStatus, watchRuns } from "/runs.js";
import { nextDue, scheduleStatus, scheduleTime, watchSchedules } from "/schedules.js";
import { openSelfImprovement, selfImprovementSvg } from "/self-improvement.js";
import { openWizard, wizardSvg } from "/wizard.js";
import { openWorkflowById } from "/workflows.js";

export function renderWorkspace(items, view) {
  const finder = view.closest(".finder");
  const overview = document.createElement("div");
  overview.className = "workspace-overview";
  overview.innerHTML = `
    <section class="wizard-feature">
      <div>
        <h4>Workflow Wizard</h4>
        <p>Describe what you want to build. The wizard puts together the agents, tools, and connections.</p>
        <button type="button" class="feature-launch" data-launch="wizard">Create a workflow <span aria-hidden="true">↗</span></button>
      </div>
      <div class="feature-art" aria-hidden="true">${wizardSvg()}</div>
    </section>
    <section class="wizard-feature">
      <div>
        <h4>Self-Improvement</h4>
        <p>A Kanban board on which LittleWhale's own teams propose fixes and features for its code and build them, each waiting for your approval.</p>
        <button type="button" class="feature-launch" data-launch="self-improvement">Open the board <span aria-hidden="true">↗</span></button>
      </div>
      <div class="feature-art" aria-hidden="true">${selfImprovementSvg()}</div>
    </section>
    <div class="overview-lists">
      <section><header><h4>Workflows</h4><button type="button" data-go="workflows" aria-label="View all workflows">View all</button></header>
        <div class="overview-rows" data-list="workflows"></div></section>
      <section><header><h4>Recent runs</h4><button type="button" data-go="runs">Open Runs</button></header>
        <div class="overview-rows" data-list="runs"></div></section>
      <section><header><h4>Schedules</h4><button type="button" data-go="schedules">Open Schedules</button></header>
        <div class="overview-rows" data-list="schedules">Loading schedules…</div></section>
    </div>`;
  items.replaceWith(overview);
  overview.querySelector('[data-launch="wizard"]').onclick = openWizard;
  overview.querySelector('[data-launch="self-improvement"]').onclick = () => openSelfImprovement();
  for (const button of overview.querySelectorAll("[data-go]")) {
    button.onclick = () => finder.showLocation(button.dataset.go);
  }

  const workflows = overview.querySelector('[data-list="workflows"]');
  const recent = overview.querySelector('[data-list="runs"]');
  workflows.textContent = "Loading workflows…";
  async function loadWorkflows() {
    try {
      const result = await request("GET", "/api/workflows");
      const rows = result.workflows.slice(0, 4).map((workflow) => {
        const count = workflow.nodes.length;
        const detail = workflow.builtin ? "Built in" : `${count} ${count === 1 ? "node" : "nodes"}`;
        return row(workflow.name, detail, () => openWorkflowById(workflow.id));
      });
      workflows.replaceChildren(...rows);
      if (!rows.length) workflows.textContent = "Your saved workflows will appear here.";
    } catch {
      workflows.textContent = "Could not load workflows.";
    }
  }

  let previous;
  const stopRuns = watchRuns((runs) => {
    // A board's runs are listed with their board, not here.
    const latest = userRuns(runs).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 4);
    const entries = latest.map((run) => [run.id, run.name, runStatus(run)]);
    const signature = JSON.stringify(entries);
    if (signature === previous) return;
    previous = signature;
    recent.replaceChildren(...entries.map(([id, name, status]) => row(name, status, () => openRunView(id))));
    if (!entries.length) recent.textContent = "No runs yet. Launch a workflow from Runs to see its journal here.";
  });
  const schedules = overview.querySelector('[data-list="schedules"]');
  const stopSchedules = watchSchedules((tasks) => {
    const rows = tasks.slice(0, 4).map((task) => {
      const due = nextDue(task);
      const detail = due && !task.running && !task.due?.length ? scheduleTime(due) : scheduleStatus(task);
      return row(task.title || task.id, detail, () => finder.showLocation("schedules", task.id));
    });
    schedules.replaceChildren(...rows);
    if (!rows.length) schedules.textContent = "No scheduled tasks.";
  }, () => {
    schedules.textContent = "Could not load schedules.";
  });
  document.addEventListener("workflows-changed", loadWorkflows);
  loadWorkflows();
  return () => {
    stopRuns();
    stopSchedules();
    document.removeEventListener("workflows-changed", loadWorkflows);
  };
}

function row(name, detail, open) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "overview-row";
  const label = document.createElement("strong");
  label.textContent = name;
  const meta = document.createElement("small");
  meta.textContent = detail;
  button.append(label, meta);
  button.onclick = open;
  return button;
}
