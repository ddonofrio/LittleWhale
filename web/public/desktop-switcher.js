// The control that goes between the desktops: a small handle in the middle of the top edge with a dot for each one,
// which opens into their names under the mouse, with a tap, or with Enter. Ctrl+Alt+Left and Ctrl+Alt+Right go to the
// neighbour without it. A desktop that has something new for the user lights its dot. It uses the desktops only
// through their manager (desktops.js), so another control can take its place in start.js.
import { desktops } from "/desktops.js";

/** Put the switcher on the page, before the desktops, so it is the first stop of the Tab key. */
export function mountDesktopSwitcher() {
  const nav = document.createElement("nav");
  nav.className = "desktop-switcher";
  nav.setAttribute("aria-label", "Desktops");
  nav.innerHTML = `
    <button type="button" class="desktop-switcher-handle" aria-expanded="false" aria-controls="desktop-switcher-list"></button>
    <div class="desktop-switcher-list" id="desktop-switcher-list" hidden></div>
    <span class="desktop-switcher-status" role="status"></span>`;
  const handle = nav.querySelector(".desktop-switcher-handle");
  const list = nav.querySelector(".desktop-switcher-list");
  const status = nav.querySelector(".desktop-switcher-status");
  const names = () => [...list.children];

  function open(yes) {
    list.hidden = !yes;
    handle.setAttribute("aria-expanded", String(yes));
  }

  function draw() {
    const row = desktops.list();
    const current = row.find((item) => item.id === desktops.shown);
    const asking = row.filter((item) => item.attention);
    if (asking.length) nav.dataset.attention = "true";
    else delete nav.dataset.attention;
    handle.setAttribute("aria-label", `Desktops: ${current.label} is shown`);
    handle.replaceChildren(...row.map((item) => mark(document.createElement("i"), item)));
    list.replaceChildren(
      ...row.map((item) => {
        const button = mark(document.createElement("button"), item);
        button.type = "button";
        button.textContent = item.label;
        if (item.attention) button.title = "Something new for you";
        button.addEventListener("click", () => {
          open(false);
          desktops.show(item.id);
        });
        return button;
      }),
    );
    const news = asking.map((item) => `${item.label} has something new for you.`).join(" ");
    if (status.textContent !== news) status.textContent = news;
  }

  /** Give a dot or a name the state of its desktop. */
  function mark(el, { id, attention }) {
    if (id === desktops.shown) el.setAttribute("aria-current", "true");
    if (attention) el.dataset.attention = "true";
    return el;
  }

  // A tap or a key opens the names and goes to the one shown; a mouse opens them by coming near.
  handle.addEventListener("click", () => {
    open(true);
    names().find((button) => button.hasAttribute("aria-current")).focus();
  });
  nav.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") open(true);
  });
  nav.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse" && !list.contains(document.activeElement)) open(false);
  });
  nav.addEventListener("focusout", (event) => {
    if (!nav.contains(event.relatedTarget)) open(false);
  });
  addEventListener("pointerdown", (event) => {
    if (!nav.contains(event.target)) open(false);
  });
  nav.addEventListener("keydown", (event) => {
    if (list.hidden || event.ctrlKey || event.altKey || event.metaKey) return;
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === "Escape") {
      handle.focus();
      open(false);
    } else if (step) {
      const at = names().indexOf(document.activeElement);
      names()[Math.max(0, Math.min(at + step, names().length - 1))].focus();
    } else return;
    event.preventDefault();
  });
  addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || !event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) return;
    if (document.querySelector("dialog:modal")) return;
    event.preventDefault();
    desktops.step(step);
  });

  desktops.onChange(draw);
  draw();
  document.getElementById("desktops").before(nav);
}
