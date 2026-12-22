// Desktop windows: a panel that opens from an icon, drags by its bar, resizes by its right and
// bottom edges, and closes. A window stays on the desktop it opened on (desktops.js).
import { desktops } from "/desktops.js";

const windows = new Map();
const closeHandlers = new WeakMap();
const openers = new WeakMap();
let topLayer = 10;
const CASCADE = 28; // how far down and right a new window opens from the frontmost one
const MIN_WIDTH = 420;
const MIN_HEIGHT = 260;

/**
 * Open the window with this id, or bring it to the front when it is already open; when it is open on another desktop
 * than the host asked for, that desktop is shown.
 * @param {{ id: string, title: string, host: HTMLElement, icon?: string, at?: { x: number, y: number }, from?: { x: number, y: number }, onClose?: () => void }} options
 *   `icon` is the image shown at the left of the bar; without one the bar shows a small diamond.
 *   `at` is where the window's top-left corner opens, in host coordinates; without it the window opens a little
 *   down and right of the host's frontmost window, or centered when no other window is open there.
 *   `from` is the point, in host coordinates, the window grows out of.
 *   `onClose` runs when the window closes, by its button or Escape.
 * @returns {HTMLElement} the window element; fill its `.window-body`.
 */
export function openWindow({ id, title, host, icon, at, from, onClose }) {
  const existing = windows.get(id);
  if (existing) {
    if (!host.contains(existing)) desktops.showOf(existing);
    raise(existing);
    return existing;
  }

  const el = document.createElement("section");
  openers.set(el, document.activeElement);
  el.className = "window";
  el.dataset.windowId = id;
  el.tabIndex = -1;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", title);
  el.innerHTML = `
    <div class="window-frame">
      <div class="window-inner">
        <header class="window-bar">
          <span class="window-mark"></span>
          <h2 class="window-title"></h2>
          <button class="window-close" type="button" aria-label="Close"></button>
        </header>
        <div class="window-body"></div>
      </div>
    </div>
    <div class="window-resize" data-edge="e" aria-hidden="true"></div>
    <div class="window-resize" data-edge="s" aria-hidden="true"></div>
    <div class="window-resize" data-edge="se" aria-hidden="true"></div>`;
  el.querySelector(".window-title").textContent = title;
  if (icon) {
    const img = document.createElement("img");
    img.className = "window-icon";
    img.src = icon;
    img.alt = "";
    img.draggable = false;
    el.querySelector(".window-mark").replaceWith(img);
  }
  host.append(el);

  // At the requested point; otherwise cascaded down and right of the frontmost window, or centered when none
  // is open. Either way, kept inside the host.
  const front = frontmost(host);
  const target = at ??
    (front
      ? { x: front.offsetLeft + CASCADE, y: front.offsetTop + CASCADE }
      : { x: (host.clientWidth - el.offsetWidth) / 2, y: (host.clientHeight - el.offsetHeight) / 2 });
  const x = Math.max(0, Math.min(target.x, host.clientWidth - el.offsetWidth));
  const y = Math.max(0, Math.min(target.y, host.clientHeight - el.offsetHeight));
  place(el, x, y);
  if (from) el.style.transformOrigin = `${from.x - x}px ${from.y - y}px`;

  el.addEventListener("pointerdown", () => raise(el), true);
  el.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close(id);
  });
  el.querySelector(".window-close").addEventListener("click", () => close(id));
  makeDraggable(el, el.querySelector(".window-bar"), host);
  for (const handle of el.querySelectorAll(".window-resize")) makeResizable(el, handle, host);

  closeHandlers.set(el, onClose);
  windows.set(id, el);
  raise(el);
  return el;
}

/** Close the window with this id, if it is open. */
export function closeWindow(id) {
  close(id);
}

/** Replace what runs when an open window closes. */
export function setWindowCloseHandler(el, onClose) {
  closeHandlers.set(el, onClose);
}

/** Change the title of an open window. */
export function setWindowTitle(el, title) {
  el.querySelector(".window-title").textContent = title;
  el.setAttribute("aria-label", title);
}

function close(id) {
  const el = windows.get(id);
  if (!el) return;
  windows.delete(id);
  closeHandlers.get(el)?.();
  el.inert = true;
  el.classList.add("closing");
  const host = el.parentElement;
  const front = frontmost(host);
  const opener = openers.get(el);
  if (host.contains(opener) && (!front || front.contains(opener))) opener.focus({ preventScroll: true });
  else front?.focus({ preventScroll: true });
  el.addEventListener("animationend", () => el.remove(), { once: true });
}

/** The frontmost window of a desktop's host. */
function frontmost(host) {
  let front = null;
  for (const el of windows.values()) if (host.contains(el) && (!front || Number(el.style.zIndex) > Number(front.style.zIndex))) front = el;
  return front;
}

function raise(el) {
  el.style.zIndex = String(++topLayer);
  if (!el.contains(document.activeElement)) desktops.focus(el);
}

function place(el, x, y) {
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
}

/** Dragging the right edge, the bottom edge, or the bottom-right corner resizes the window, within the host. */
function makeResizable(el, handle, host) {
  const edge = handle.dataset.edge;
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY, width: el.offsetWidth, height: el.offsetHeight };
    handle.setPointerCapture(event.pointerId);
    el.classList.add("resizing");
    const move = (e) => {
      if (edge.includes("e")) {
        const width = start.width + e.clientX - start.x;
        el.style.width = `${Math.round(Math.min(Math.max(width, MIN_WIDTH), host.clientWidth - el.offsetLeft))}px`;
      }
      if (edge.includes("s")) {
        const height = start.height + e.clientY - start.y;
        el.style.height = `${Math.round(Math.min(Math.max(height, MIN_HEIGHT), host.clientHeight - el.offsetTop))}px`;
      }
    };
    const end = () => {
      el.classList.remove("resizing");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  });
}

function makeDraggable(el, bar, host) {
  bar.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target.closest(".window-close")) return;
    const startX = event.clientX - el.offsetLeft;
    const startY = event.clientY - el.offsetTop;
    bar.setPointerCapture(event.pointerId);
    const move = (e) => {
      // Keep enough of the bar on screen to grab the window again.
      const x = Math.min(Math.max(e.clientX - startX, 80 - el.offsetWidth), host.clientWidth - 80);
      const y = Math.min(Math.max(e.clientY - startY, 0), host.clientHeight - bar.offsetHeight);
      place(el, x, y);
    };
    const end = () => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", end);
      bar.removeEventListener("pointercancel", end);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", end);
    bar.addEventListener("pointercancel", end);
  });
}
