// Desktop windows: a tinted-glass panel that opens from an icon, drags by its bar, and closes.
const windows = new Map();
let topLayer = 10;

/**
 * Open the window with this id, or bring it to the front when it is already open.
 * @param {{ id: string, title: string, host: HTMLElement, icon?: string, from?: { x: number, y: number } }} options
 *   `icon` is the image shown at the left of the bar; without one the bar shows a small diamond.
 *   `from` is the point, in host coordinates, the window grows out of.
 * @returns {HTMLElement} the window element; fill its `.window-body`.
 */
export function openWindow({ id, title, host, icon, from }) {
  const existing = windows.get(id);
  if (existing) {
    raise(existing);
    return existing;
  }

  const el = document.createElement("section");
  el.className = "window";
  el.tabIndex = -1;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", title);
  el.innerHTML = `
    <div class="window-frame">
      <div class="window-inner">
        <header class="window-bar">
          <span class="window-mark"></span>
          <h2 class="window-title"></h2>
          <span class="window-grip"></span>
          <button class="window-close" type="button" aria-label="Close"></button>
        </header>
        <div class="window-body"></div>
      </div>
    </div>
    <div class="window-edge" aria-hidden="true"></div>`;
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

  // Centered, with each further window stepped down and right.
  const step = windows.size * 28;
  const x = Math.max(0, (host.clientWidth - el.offsetWidth) / 2 + step);
  const y = Math.max(0, (host.clientHeight - el.offsetHeight) / 2 + step);
  place(el, x, y);
  if (from) el.style.transformOrigin = `${from.x - x}px ${from.y - y}px`;

  el.addEventListener("pointerdown", () => raise(el), true);
  el.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close(id);
  });
  el.querySelector(".window-close").addEventListener("click", () => close(id));
  makeDraggable(el, el.querySelector(".window-bar"), host);

  windows.set(id, el);
  raise(el);
  return el;
}

function close(id) {
  const el = windows.get(id);
  if (!el) return;
  windows.delete(id);
  el.classList.add("closing");
  el.addEventListener("animationend", () => el.remove(), { once: true });
}

function raise(el) {
  el.style.zIndex = String(++topLayer);
  if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
}

function place(el, x, y) {
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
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
