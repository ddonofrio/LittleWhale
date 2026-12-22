// What a harness shows in a run's chat: files, charts, and pages. An HTML file it presents runs at once, read from the
// file on disk; every file comes with links to download it and to open its folder. Shared by every chat of a run,
// which draws its thread with live-thread.js so that what is shown here stays as the user left it.
import { chartSvg, chartTable } from "/chart-svg.js";
import { fileUrl, openFileWindow } from "/run-trace.js";
import { pageFrame } from "/show-page.js";

const AUDIO = /\.(mp3|wav|ogg|m4a)$/i;
const VIDEO = /\.(mp4|webm|mov)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const PAGE = /\.html?$/i;

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(text, action, className = "run-shown-link") {
  const el = element("button", className, text);
  el.type = "button";
  el.addEventListener("click", action);
  return el;
}

/** Copy text, or say that this browser does not let a page do it. */
async function copy(text, say, done) {
  try {
    await navigator.clipboard.writeText(text);
    say(done);
  } catch {
    say("The browser did not allow copying.");
  }
}

/** A chart, drawn from its configuration by the Web itself, with its data as a table under it. */
function chartItem(show) {
  const box = element("figure", "run-chart");
  if (show.description) box.append(element("figcaption", "", show.description));
  const drawn = show.spec ? chartSvg(show.spec) : null;
  if (drawn) {
    const holder = element("div", "run-chart-svg");
    holder.innerHTML = drawn;
    box.append(holder);
  } else box.append(element("p", "run-properties-empty", show.spec ? `A ${show.spec.type} chart: its data is below.` : "This chart was too large to keep."));
  if (show.spec) {
    const { head, rows } = chartTable(show.spec);
    const fold = element("details", "run-chart-data");
    fold.open = !drawn;
    fold.append(element("summary", "", "Data"));
    const table = element("table");
    const tr = element("tr");
    for (const cell of head) tr.append(element("th", "", cell));
    table.append(tr);
    for (const row of rows.slice(0, 200)) {
      const line = element("tr");
      for (const cell of row) line.append(element("td", "", cell));
      table.append(line);
    }
    fold.append(table);
    box.append(fold);
  }
  return box;
}

/**
 * What the harnesses of a run show.
 * @param {string} runId
 * @returns {{ entry: (run: object, message: object, make: () => Element) => Element | { key: string, make: () => Element } }}
 *   `entry`: a message of the run as an entry of its thread (live-thread.js `drawEntries`). `make` gives its item
 *   (run-chat.js `messageItem`); what the message shows goes under its text, and such an entry has a key, so that a
 *   page in use or a player goes on while the thread is drawn again.
 */
export function runShown(runId) {
  /** The pages of `render_html` already read, by id, and the code of the pages the user agreed to see. */
  const pages = new Map();
  const agreed = new Set();

  /**
   * A page in a sandboxed frame (show-page.js): scripts run in an opaque origin, and a page that does not reach the
   * network gets none. One that does is drawn only when the user asks. `read` gives `{ html, network }`, or `{ error }`.
   */
  function pageItem({ title, read, className = "" }) {
    const box = element("div", "run-page");
    const draw = ({ html, network }) => {
      const frame = document.createElement("iframe");
      const attributes = pageFrame(html, network);
      frame.setAttribute("sandbox", attributes.sandbox);
      frame.setAttribute("referrerpolicy", attributes.referrerpolicy);
      if (attributes.csp) frame.setAttribute("csp", attributes.csp);
      frame.title = title;
      frame.className = `run-page-frame${className}`;
      frame.srcdoc = attributes.srcdoc;
      box.replaceChildren(frame);
    };
    const load = async () => {
      const page = await read().catch(() => ({ error: "The server did not answer." }));
      if (page.error) box.replaceChildren(element("p", "run-properties-empty", page.error));
      else if (!page.network || agreed.has(page.html)) draw(page);
      else {
        const show = () => {
          agreed.add(page.html);
          draw(page);
        };
        box.replaceChildren(element("p", "run-stat-note", "This page's code reaches the network or navigates away. It runs sandboxed, apart from LittleWhale."), button("Show the page", show, "harness-small-button"));
      }
    };
    load();
    return box;
  }

  /** A page a harness drew with `render_html`, kept in the run's logs. */
  function renderedPage(show) {
    const read = async () => {
      if (!pages.has(show.htmlId)) {
        const response = await fetch(`/api/runs/${runId}/page?id=${encodeURIComponent(show.htmlId)}`);
        pages.set(show.htmlId, response.ok ? { html: await response.text(), network: show.network } : { error: "This page is no longer kept." });
      }
      return pages.get(show.htmlId);
    };
    return pageItem({ title: show.title ?? "A page a harness made", read });
  }

  /** A presented HTML file, read from the environment as it is now. */
  function presentedPage(url, name) {
    const read = async () => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) return { error: (await response.json().catch(() => ({}))).error ?? "This page cannot be read." };
      return { html: await response.text(), network: response.headers.get("x-littlewhale-network") !== "false" };
    };
    return pageItem({ title: name, read, className: " run-page-presented" });
  }

  /** The links of a file the harness presents: the file itself, and its folder in the computer's file manager. */
  function fileLinks({ message, index, file, name, pageUrl }) {
    const row = element("div", "run-shown-links");
    const said = element("p", "run-shown-said");
    said.setAttribute("role", "status");
    said.hidden = true;
    const say = (...content) => {
      said.replaceChildren(...content);
      said.hidden = false;
    };
    if (pageUrl) {
      const open = element("a", "run-shown-link run-shown-name", name);
      open.href = pageUrl;
      open.target = "_blank";
      open.rel = "noopener noreferrer";
      open.title = `Open ${file.path} in a tab of its own`;
      row.append(open);
    }
    const download = element("a", "run-shown-link", "Download");
    download.href = fileUrl(runId, file.path);
    download.download = name;
    row.append(download);
    if (pageUrl) {
      const copyCode = async () => {
        const response = await fetch(fileUrl(runId, file.path), { cache: "no-store" }).catch(() => null);
        if (response?.ok) await copy(await response.text(), say, "The page's code is copied.");
        else say("This file can no longer be read.");
      };
      row.append(button("Copy code", copyCode));
    }
    const openFolder = async () => {
      const response = await fetch(`/api/runs/${runId}/folder`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: message.id, file: index }) }).catch(() => null);
      const answer = (await response?.json().catch(() => null)) ?? { error: "The server did not answer." };
      if (response?.ok) {
        said.hidden = true;
        return;
      }
      if (!answer.folder) {
        say(answer.error);
        return;
      }
      const copied = element("span");
      say(`${answer.error} The file is in `, element("code", "", answer.folder), " ", button("Copy the path", () => copy(answer.folder, (text) => (copied.textContent = ` ${text}`), "Copied.")), copied);
    };
    row.append(button("Open folder", openFolder));
    const box = element("div");
    box.append(row, said);
    return box;
  }

  /** The file itself: an HTML page running, an image shown, audio and video with a player, else a card that opens it. */
  function filePreview(file, name, pageUrl) {
    if (pageUrl) return presentedPage(pageUrl, name);
    const type = file.mediaType ?? "";
    const url = fileUrl(runId, file.path);
    const video = /^video\//.test(type) || VIDEO.test(file.path);
    if (video || /^audio\//.test(type) || AUDIO.test(file.path)) {
      const player = document.createElement(video ? "video" : "audio");
      player.controls = true;
      player.preload = "metadata";
      player.src = url;
      player.className = "run-shown-player";
      player.title = file.description ?? name;
      return player;
    }
    const open = button("", () => openFileWindow(runId, file.path), "run-attachment");
    open.title = file.description ? `${file.path}: ${file.description}` : file.path;
    if (/^image\//.test(type) || IMAGE.test(file.path)) {
      const image = document.createElement("img");
      image.src = url;
      image.alt = file.description ?? file.path;
      image.loading = "lazy";
      open.append(image);
    } else open.textContent = `📄 ${file.path}`;
    return open;
  }

  function shownFiles(message) {
    const box = element("div", "run-attachments run-shown");
    message.show.files.forEach((file, index) => {
      if (file.outside) {
        box.append(element("span", "run-attachment", `📄 ${file.path} (outside the environment)`));
        return;
      }
      const name = file.path.split(/[\\/]/).pop();
      const pageUrl = PAGE.test(file.path) ? `/api/runs/${runId}/page?message=${encodeURIComponent(message.id)}&file=${index}` : null;
      const item = element("div", `run-shown-file${pageUrl ? " page" : ""}`);
      item.append(filePreview(file, name, pageUrl), fileLinks({ message, index, file, name, pageUrl }));
      box.append(item);
    });
    return box;
  }

  function shownElement(message) {
    if (message.show.kind === "chart") return chartItem(message.show);
    if (message.show.kind === "html") return renderedPage(message.show);
    return shownFiles(message);
  }

  return {
    entry(run, message, make) {
      if (!message.show) return make();
      const withShow = () => {
        const item = make();
        item.querySelector(".run-message-body").append(shownElement(message));
        return item;
      };
      // A restart numbers its messages from the first again: the run's start tells them apart.
      return { key: `${run.startedAt} ${message.id}`, make: withShow };
    },
  };
}
