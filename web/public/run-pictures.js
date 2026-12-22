// The pictures the agents of a run are shown (a browser's screenshots, a picture file an agent reads), as thumbnails in
// the run's journal: in the journal of the whole run, a strip for the pictures an agent saw one after another, the
// newest first; in an agent's own, each under the step that showed it. A click opens one at its full size. What
// groups them is pictures.js; the run's logs keep them (web/picture-log.mjs), and the page is sent their names.
import { agentSvg } from "/agents.js";
import { request } from "/api.js";
import { desktop } from "/desktops.js";
import { drawEntries } from "/live-thread.js";
import { pictureStrips } from "/pictures.js";
import { LIMITS } from "/run.js";
import { openWindow } from "/window.js";

/** The thumbnails a strip shows, and how many more each click on its last button adds. */
const STRIP = 24;
/** What a window takes besides the picture in it, in pixels. */
const FRAME = { width: 40, height: 110 };

const clock = (at, options = {}) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", ...options });

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * The pictures of a run, for its journal.
 * @param {string} runId
 */
export function runPictures(runId) {
  /** What the server told so far, of the run as it started at `startedAt`: a restart begins again. */
  let known = { startedAt: null, pictures: [] };
  /** The strips made, by key, each `{ element, draw }`. */
  const strips = new Map();
  const urlOf = (file) => `/api/runs/${runId}/picture?file=${encodeURIComponent(file)}`;

  /** Open a picture in a window as large as it is, or as the desktop allows. */
  function openPicture(picture, title) {
    const host = desktop();
    const win = openWindow({ id: `run-picture-${runId}-${picture.file}`, title, host });
    const body = win.querySelector(".window-body");
    if (body.childElementCount) return;
    win.style.width = `${Math.max(420, Math.min(picture.width + FRAME.width, host.clientWidth - win.offsetLeft - 24))}px`;
    win.style.height = `${Math.max(260, Math.min(picture.height + FRAME.height, host.clientHeight - win.offsetTop - 24))}px`;
    body.classList.add("run-file-body");
    const bar = element("div", "run-file-bar");
    const raw = element("a", "form-button", "Open raw");
    raw.href = urlOf(picture.file);
    raw.target = "_blank";
    raw.rel = "noopener";
    bar.append(element("span", "run-file-path", `${picture.width} × ${picture.height} pixels`), raw);
    const image = element("img", "run-file-image");
    image.src = urlOf(picture.file);
    image.alt = title;
    body.append(bar, image);
  }

  /** A picture as a small button, with when it was seen under it when `at` is given. */
  function thumbnail(picture, title, at = null) {
    const button = element("button", "run-picture");
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-label", title);
    const image = element("img");
    image.loading = "lazy";
    image.decoding = "async";
    image.alt = "";
    image.src = urlOf(picture.file);
    image.addEventListener("error", () => image.replaceWith(element("span", "run-picture-gone", "No longer kept")));
    button.append(image);
    if (at) button.append(element("span", "run-picture-time", at));
    button.addEventListener("click", () => openPicture(picture, title));
    return button;
  }

  /** A strip's entry in the journal; `draw` shows what it holds now without touching the thumbnails already there. */
  function stripElement() {
    const li = element("li", "run-message from-harness run-pictures");
    const avatar = element("span", "run-message-avatar");
    avatar.innerHTML = agentSvg();
    const meta = element("span", "run-message-meta");
    const row = element("div", "run-picture-row");
    const body = element("div", "run-message-body");
    body.append(meta, row);
    li.append(avatar, body);
    let shown = STRIP;
    let last = null;
    const draw = (strip) => {
      last = strip;
      const { label, pictures } = strip;
      const [first, newest] = [clock(pictures[0].at), clock(pictures.at(-1).at)];
      meta.textContent = `${label} saw ${pictures.length === 1 ? "a picture" : `${pictures.length} pictures`} · ${first === newest ? newest : `${first} – ${newest}`}`;
      const entries = pictures.slice(-shown).reverse().map((picture) => ({
        key: `picture ${picture.number}`,
        make: () => {
          const at = clock(picture.at, { second: "2-digit" });
          return thumbnail(picture, `${label} · ${picture.tool} · ${at}`, at);
        },
      }));
      const earlier = pictures.length - entries.length;
      if (earlier > 0) {
        const more = element("button", "run-picture-more", `${earlier} earlier`);
        more.type = "button";
        more.addEventListener("click", () => {
          shown += STRIP;
          draw(last);
        });
        entries.push(more);
      }
      // What the user went back to look at stays under their eyes while new pictures enter before it.
      const held = row.scrollLeft > 0 ? row.firstElementChild : null;
      const before = held?.offsetLeft;
      drawEntries(row, entries);
      if (held?.isConnected) row.scrollLeft += held.offsetLeft - before;
    };
    return { element: li, draw };
  }

  return {
    /** Ask for the pictures seen since the last time; resolves with whether there are any. */
    async refresh({ startedAt }) {
      if (known.startedAt !== startedAt) known = { startedAt, pictures: [] };
      const had = known;
      const answer = await request("GET", `/api/runs/${runId}/pictures?after=${had.pictures.length}`).catch(() => null);
      if (known !== had || !answer?.pictures.length) return false;
      known = { startedAt, pictures: [...had.pictures, ...answer.pictures.map((picture, index) => ({ ...picture, number: had.pictures.length + index }))] };
      return true;
    },

    /** How many pictures are known. */
    count: () => known.pictures.length,

    /**
     * The strips of the whole run's journal, each `{ at, el }` with `el` an entry of its thread (live-thread.js).
     * @param {object} run
     * @param {{ id: string, at: string }[]} entries  what the journal shows besides, oldest first
     * @param {(picture: object) => string} labelOf  who saw a picture
     */
    strips(run, entries, labelOf) {
      if (known.startedAt !== run.startedAt) return [];
      // The oldest messages of a long run have given way to new ones, and the pictures seen among them with them.
      const from = run.messages.length >= LIMITS.messages ? run.messages[0].at : "";
      return pictureStrips(entries, known.pictures.filter((picture) => picture.at >= from), labelOf).map((strip) => {
        const key = `${run.startedAt} ${strip.key}`;
        const make = () => {
          const made = stripElement();
          strips.set(key, made);
          made.draw(strip);
          return made.element;
        };
        const made = strips.get(key);
        if (made?.element.isConnected) made.draw(strip);
        return { at: strip.at, el: { key, make } };
      });
    },

    /** A step of an agent's journal, `line`, with the pictures it showed the agent under it. */
    step(line, { key, label, entry }) {
      const make = () => {
        const row = element("div", "run-picture-row");
        for (const picture of entry.pictures) row.append(thumbnail(picture, `${label} · ${entry.text} · ${clock(entry.time, { second: "2-digit" })}`));
        const li = element("li", "run-step-pictures");
        li.append(line, row);
        return li;
      };
      return { key, make };
    },
  };
}
