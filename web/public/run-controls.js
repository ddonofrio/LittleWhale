// What a user does to a live harness of a run, from the properties of a harness node or of one of its agents: the
// permission mode, plan mode, the goal, compacting now, the working directory; what each of its turns changed in the
// environment's files, a file's diff, and reverting to before a turn, shown first as a dry run and undone later;
// and continuing from another tool's transcript. Each control shows only when the harness turns its feature on
// (harness-options.js, liveControls). Every action is a command a feature offers on the node, which the server opens
// when it is not open (POST /api/runs/<id>/nodes/<node>/command). See web/README.md, "Runs".
import { confirmDialog } from "/dialog.js";
import { PERMISSION_MODES, liveControls } from "/harness-options.js";
import { openWindow } from "/window.js";

const desktop = () => document.getElementById("desktop");

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(text, action, title = "") {
  const el = element("button", "harness-small-button run-control-button", text);
  el.type = "button";
  if (title) el.title = title;
  el.addEventListener("click", action);
  return el;
}

/** Run a command on a harness node; resolves `{ok, result}` or `{ok: false, error}`. */
export async function nodeCommand(runId, nodeId, name, params = {}) {
  const response = await fetch(`/api/runs/${runId}/nodes/${nodeId}/command`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, params }) });
  const body = await response.json().catch(() => ({}));
  return response.ok ? { ok: true, result: body.result } : { ok: false, error: body.error ?? "The server did not answer." };
}

/** What a command's result says, in a line. */
function resultText(name, result) {
  if (typeof result?.text === "string" && result.text) return result.text;
  if (name === "permission-mode") return `The permission mode is now ${result?.mode}.`;
  if (name === "compact") return result?.compacted ? `Compacted: ${result.before ?? "?"} → ${result.after ?? "?"} tokens.` : "Nothing to compact now; it compacts when its turn ends if it is working.";
  if (name === "working-directory") return `The working directory is ${result?.directory ?? result?.path ?? result}.`;
  return "Done.";
}

/**
 * The controls of a live agent: `harness` is the saved harness, `agentId` the LittleWhale agent (null for the
 * harness's lead as the harness sets it), `session` the agent's session (null for the node's own). `files` the
 * environment's files, for the latest plan.
 */
export function controlsElement({ runId, node, harness, agentId = null, session = null, active, registry = null, files = [], openFile }) {
  const box = element("section", "run-controls");
  if (!harness) {
    box.append(element("p", "run-properties-empty", "This harness no longer exists."));
    return box;
  }
  const shown = liveControls(harness, agentId);
  const status = element("p", "run-control-status");
  status.setAttribute("role", "status");
  const run = async (name, params) => {
    status.textContent = "…";
    const answer = await nodeCommand(runId, node.id, name, { ...(session ? { session } : {}), ...params });
    status.textContent = answer.ok ? resultText(name, answer.result) : answer.error;
    status.classList.toggle("failed", !answer.ok);
    return answer;
  };
  const row = (label, ...controls) => {
    const line = element("div", "run-control");
    line.append(element("span", "run-control-label", label), ...controls);
    box.append(line);
  };
  if (!active) box.append(element("p", "run-properties-empty", "The run has ended: its harnesses take no commands."));

  if (shown.permissionMode) {
    const select = element("select");
    select.setAttribute("aria-label", "Permission mode");
    const choices = registry?.groups.flatMap((group) => group.features).find((feature) => feature.id === "permission-modes")?.options.find((option) => option.id === "permissionMode")?.choices ?? PERMISSION_MODES;
    select.add(new Option("Choose a mode…", ""));
    for (const choice of choices) select.add(new Option(choice.label, choice.id));
    select.title = shown.startMode ? `It starts as the harness sets it: ${choices.find((choice) => choice.id === shown.startMode)?.label ?? shown.startMode}.` : "";
    select.addEventListener("change", () => select.value && run("permission-mode", { mode: select.value }));
    row("Permission mode", select);
  }
  if (shown.planMode) {
    const text = element("input");
    text.placeholder = "What to plan (optional)";
    text.setAttribute("aria-label", "What to plan");
    row("Plan mode", text, button("On", () => run("plan-mode", { active: true, ...(text.value.trim() ? { text: text.value.trim() } : {}) }), "Explore and write a plan for you to review before anything changes"), button("Off", () => run("plan-mode", { active: false })));
    const plans = files.filter((file) => file.path.startsWith(".littlewhale/plans/")).sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    if (plans.length) row("Its plan", button(plans[0].path.split("/").pop(), () => openFile(plans[0].path)));
  }
  if (shown.goal) {
    const objective = element("input");
    objective.placeholder = "A goal to work toward";
    objective.setAttribute("aria-label", "Goal");
    row("Goal", button("Show", () => run("goal", { action: "show" })), button("Pause", () => run("goal", { action: "pause" })), button("Resume", () => run("goal", { action: "resume" })), button("Clear", () => run("goal", { action: "clear" })));
    row("", objective, button("Set", () => objective.value.trim() && run("goal", { action: "create", objective: objective.value.trim() })));
  }
  if (shown.compact) row("Context", button("Compact now", () => run("compact", {}), "Compact the conversation now, or when its turn ends if it is working"));
  if (shown.workingDirectory) {
    const path = element("input");
    path.placeholder = "A folder inside the environment";
    path.setAttribute("aria-label", "Working directory");
    row("Working directory", path, button("Show", () => run("working-directory", {})), button("Move", () => path.value.trim() && run("working-directory", { path: path.value.trim() })));
  }
  if (shown.transcriptImport && !session) {
    const input = element("input");
    input.type = "file";
    input.accept = ".jsonl,application/json,text/plain";
    input.hidden = true;
    input.addEventListener("change", async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      status.textContent = "…";
      const response = await fetch(`/api/runs/${runId}/nodes/${node.id}/import`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transcript: await file.text() }) });
      const body = await response.json().catch(() => ({}));
      status.textContent = response.ok ? `It continues the imported conversation: ${body.messages} messages.` : (body.error ?? "The transcript could not be imported.");
      status.classList.toggle("failed", !response.ok);
    });
    row("Conversation", input, button("Continue from a transcript…", () => input.click(), "A Claude Code or Codex session (JSONL) becomes this harness's conversation"));
  }
  if (box.querySelector(".run-control")) box.append(status);
  else box.append(element("p", "run-properties-empty", "This harness offers nothing to change while it runs."));
  for (const control of box.querySelectorAll("button, select, input")) control.disabled = !active;
  return box;
}

const STATUS = { added: "added", modified: "changed", deleted: "deleted", untracked: "too large to follow" };
/** The changes last loaded of each harness node, so the panel drawn again keeps showing them. */
const loaded = new Map();

/**
 * What each turn of a harness node changed, loaded when asked: the files with their lines added and removed, a
 * file's diff in a window, Revert to before this turn (a dry run first, then on confirmation), and Undo of a revert.
 */
export function changesElement({ runId, node, canRevert, active }) {
  const box = element("section", "run-changes");
  const status = element("p", "run-control-status");
  const list = element("div", "run-changes-list");
  const load = async () => {
    status.textContent = "Loading…";
    const answer = await nodeCommand(runId, node.id, "file-changes");
    if (!answer.ok) {
      status.textContent = answer.error;
      return;
    }
    status.textContent = "";
    loaded.set(`${runId}:${node.id}`, answer.result);
    draw(answer.result);
  };
  const draw = (changes) => {
    list.replaceChildren();
    const turns = [...(changes.turns ?? [])].reverse();
    if (!turns.length) list.append(element("p", "run-properties-empty", "No turn has changed a file yet."));
    for (const turn of turns) {
      const block = element("details", "run-turn-changes");
      block.open = turn === turns[0];
      block.append(element("summary", "", `Turn ${turn.turn} · ${turn.files.length} file${turn.files.length === 1 ? "" : "s"}`));
      const files = element("ul", "run-files");
      for (const file of turn.files) {
        const li = element("li");
        const open = element("button", "run-file");
        open.type = "button";
        open.title = "Show the diff";
        const counts = file.status === "untracked" ? "" : ` +${file.added ?? 0} −${file.removed ?? 0}`;
        open.append(element("span", "run-file-name", file.path), element("span", "run-file-meta", `${STATUS[file.status] ?? file.status}${counts}`));
        open.addEventListener("click", () => openDiff(runId, node, turn.turn, file.path));
        li.append(open);
        files.append(li);
      }
      block.append(files);
      if (canRevert && active) block.append(button("Revert to before this turn", () => revert(turn.turn), "Put the files back as they were before this turn; the conversation goes on from before it"));
      list.append(block);
    }
    if (changes.external?.length) list.append(element("p", "run-stat-note", `${changes.external.length} change${changes.external.length === 1 ? " was" : "s were"} made when no agent was writing.`));
    for (const done of [...(changes.reverts ?? [])].reverse()) {
      const line = element("div", "run-control");
      line.append(element("span", "run-control-label", `Revert at ${new Date(done.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`));
      if (canRevert && active) line.append(button("Undo", () => undo(done.id), "Put the files back as they were before this revert"));
      list.append(line);
    }
  };
  const plan = (report) => [
    { label: "Put back", detail: [...(report.restored ?? []), ...(report.recreated ?? [])].join(", ") || "nothing" },
    { label: "Deleted", detail: (report.deleted ?? []).join(", ") || "nothing" },
    ...(report.conflicts?.length ? [{ label: "Left alone, changed since", detail: report.conflicts.map((item) => item.path ?? item).join(", ") }] : []),
    ...(report.untracked?.length ? [{ label: "Too large to put back", detail: report.untracked.map((item) => item.path ?? item).join(", ") }] : []),
  ];
  const revert = async (turn) => {
    const dry = await nodeCommand(runId, node.id, "file-revert", { turn, dryRun: true });
    if (!dry.ok) {
      status.textContent = dry.error;
      return;
    }
    const yes = await confirmDialog({ title: `Revert to before turn ${turn}?`, text: "The files go back as they were before this turn, and the conversation goes on from before it. You can undo it.", items: plan(dry.result), confirm: "Revert", cancel: "Keep them" });
    if (!yes) return;
    const done = await nodeCommand(runId, node.id, "file-revert", { turn });
    status.textContent = done.ok ? "Reverted; the conversation goes on from before that turn." : done.error;
    if (done.ok) load();
  };
  const undo = async (id) => {
    const done = await nodeCommand(runId, node.id, "file-revert", { undo: id });
    status.textContent = done.ok ? "The revert is undone." : done.error;
    if (done.ok) load();
  };
  box.append(button(loaded.has(`${runId}:${node.id}`) ? "Show them again" : "Show changes by turn", load), status, list);
  if (loaded.has(`${runId}:${node.id}`)) draw(loaded.get(`${runId}:${node.id}`));
  return box;
}

/** A file's diff in one turn, in a window of its own. */
async function openDiff(runId, node, turn, path) {
  const win = openWindow({ id: `run-diff-${runId}-${node.id}-${turn}-${path}`, title: `${path} · turn ${turn}`, host: desktop() });
  const body = win.querySelector(".window-body");
  body.classList.add("run-trace-body");
  const answer = await nodeCommand(runId, node.id, "file-diff", { turn, path });
  const diff = answer.ok ? answer.result?.files?.find((file) => file.path === path)?.diff : null;
  const pre = element("pre", "run-diff");
  if (!answer.ok) pre.textContent = answer.error;
  else if (diff === null || diff === undefined) pre.textContent = "No diff to show: the file is binary or too large to follow.";
  else {
    for (const line of diff.split("\n")) {
      const kind = line.startsWith("+") && !line.startsWith("+++") ? "added" : line.startsWith("-") && !line.startsWith("---") ? "removed" : line.startsWith("@@") ? "hunk" : "";
      pre.append(element("span", kind ? `run-diff-${kind}` : "", `${line}\n`));
    }
  }
  body.replaceChildren(pre);
}
