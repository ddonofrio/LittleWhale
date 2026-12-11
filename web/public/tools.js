// The Tools view of My Little Whale: the tool library (the repository's tools/ folder, read through /api/tools)
// as a library view of folders and tools, one tool per job. A tool opens in its own window: its name, id, and
// summary; whether this installation's engine runs it, when the engine offers it, and what it needs; for a tool
// kept as another project defines it, when that project offers it; where it is defined; its parameters; the
// description the model sees; and the system-prompt guidance about it, each prompt with a Copy button and a way to
// open it in its own prompt window.
import { FACE, FACE_DEFS, factList, renderLibrary, textBlock } from "/library-view.js";
import { openPrompt } from "/prompts.js";
import { openWindow } from "/window.js";

// A block with cut corners, extruded like the provider racks, with a wrench on its face.
const BLOCK = "M10 6h38l6 6v40H16l-6-6Z";
const WRENCH =
  "M9.6 2.1a3.25 3.25 0 0 0-3.2 4.35L2.2 10.65a1.3 1.3 0 0 0 1.85 1.85l4.2-4.2A3.25 3.25 0 0 0 12.6 5l-1.95 1.2-1.6-.45-.45-1.6Z";
const state = { path: "" };
const desktop = () => document.getElementById("desktop");

/** Fill the view with the tool library. */
export function renderTools(list, view) {
  return renderLibrary(list, view, {
    api: "/api/tools",
    root: "Tools",
    noun: ["tool", "tools"],
    state,
    itemSvg: toolSvg,
    itemTitle: (entry) => [entry.id, entry.summary, entry.experimental && "Experimental", entry.engine && engineLine(entry.engine)].filter(Boolean).join("\n"),
    open: (entry) => openTool(entry.path),
  });
}

/** Open a tool in its own window. */
async function openTool(path) {
  const win = openWindow({ id: `tool:${path}`, title: "Tool", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  body.classList.add("tool-viewer");
  body.innerHTML = `<p class="finder-empty">Loading the tool…</p>`;

  let tool;
  try {
    const response = await fetch(`/api/tools?${new URLSearchParams({ file: path })}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    tool = await response.json();
  } catch (error) {
    console.warn("LittleWhale: could not read the tool.", error);
    body.querySelector(".finder-empty").textContent = "Could not read the tool.";
    return;
  }

  win.querySelector(".window-title").textContent = tool.name;
  win.setAttribute("aria-label", tool.name);

  const head = document.createElement("header");
  head.innerHTML = `
    <h3 class="finder-title"><span class="tool-name"></span><code class="tool-id"></code></h3>
    <p class="library-where"></p>
    <p class="tool-summary"></p>`;
  head.querySelector(".tool-name").textContent = tool.name;
  head.querySelector(".tool-id").textContent = tool.id;
  head.querySelector(".library-where").textContent = tool.trail.slice(0, -1).map((crumb) => crumb.label).join(" › ");
  head.querySelector(".tool-summary").textContent = tool.summary ?? "";
  head.append(
    factList([
      ["Engine", tool.engine && engineFact(tool.engine)],
      // When LittleWhale offers the tool is the engine's; a LittleWhale file's own text stands in when the engine is not known.
      ["Offered", tool.engine?.offered ?? (tool.project ? null : tool.availability)],
      ["Needs", tool.engine?.needs.length ? tool.engine.needs.map(needText).join("; ") : null],
      [tool.project && `In ${tool.project}`, tool.project ? tool.availability : null],
      ["Status", tool.experimental ? "Experimental" : null],
      ["Source", tool.source],
    ]),
  );

  const parts = [head, section("Parameters", parameterTable(tool.parameters))];
  parts.push(
    section(
      "Description the model sees",
      tool.prompt ? promptBlock(tool.prompt) : note("This tool has no description of its own in the prompt library."),
    ),
  );
  if (tool.guidance.length) parts.push(section("Guidance in the system prompt", ...tool.guidance.map(promptBlock)));
  body.replaceChildren(...parts);
}

/** A tool's line in its icon's tooltip: whether the engine runs it here. */
function engineLine({ runnable, ready }) {
  if (!runnable) return "Not yet runnable in the engine";
  return ready ? "Runs in the engine" : "Runs in the engine; this installation lacks what it needs";
}

/** Whether the engine runs a tool, and in which family; why that is not known when the engine could not start. */
function engineFact({ runnable, family, error }) {
  if (error) return `Not known: the engine could not start. ${error}`;
  return runnable ? `Runs, in the ${family} family` : "Not yet runnable: no tool family of the engine runs it";
}

/** One thing a tool needs, with whether this installation has it. */
function needText({ text, met }) {
  return met === true ? `${text} (found)` : met === false ? `${text} (missing here)` : `${text} (depends on the run)`;
}

function section(title, ...content) {
  const el = document.createElement("section");
  el.className = "tool-section";
  const h = document.createElement("h4");
  h.textContent = title;
  el.append(h, ...content);
  return el;
}

function note(text) {
  return Object.assign(document.createElement("p"), { className: "finder-empty", textContent: text });
}

/** A prompt with its name, which opens it in its own window, above its text. */
function promptBlock(prompt) {
  const wrap = document.createElement("div");
  wrap.className = "tool-prompt";
  const link = document.createElement("button");
  link.type = "button";
  link.className = "tool-prompt-link";
  link.textContent = prompt.name;
  link.title = `Open in its own window (${prompt.path})`;
  link.addEventListener("click", () => openPrompt(prompt.path));
  wrap.append(link, textBlock(prompt.text));
  return wrap;
}

function parameterTable(parameters) {
  if (!parameters.length) return note("No parameters.");
  const table = document.createElement("table");
  table.className = "tool-parameters";
  table.innerHTML = `<thead><tr><th>Name</th><th>Type</th><th>Required</th><th>Description</th></tr></thead><tbody></tbody>`;
  const tbody = table.querySelector("tbody");
  for (const parameter of parameters) {
    const row = document.createElement("tr");
    const cells = [
      parameter.name,
      parameter.type,
      parameter.required ? "Yes" : "No",
      parameter.description + ("default" in parameter ? `${parameter.description ? " " : ""}(Default: ${JSON.stringify(parameter.default)})` : ""),
    ];
    for (const [i, value] of cells.entries()) {
      const cell = document.createElement("td");
      if (i < 2) cell.append(Object.assign(document.createElement("code"), { textContent: value }));
      else cell.textContent = value || "—";
      row.append(cell);
    }
    tbody.append(row);
  }
  return table;
}

function toolSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${FACE_DEFS}
    <path d="${BLOCK}" transform="translate(5 5)" fill="#3B21A0" stroke="#7A63D0"/>
    <path d="M54 12l5 5M54 52l5 5M16 52l5 5" stroke="#7A63D0"/>
    <path d="${BLOCK}" fill="${FACE}" stroke="#F0ECFC"/>
    <path d="${WRENCH}" transform="translate(13 11) scale(2.6)" fill="none" stroke="#3B21A0" stroke-width="1.1" stroke-linejoin="round"/></svg>`;
}
