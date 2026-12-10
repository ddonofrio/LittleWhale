// Context menus: a short list of commands that opens at the pointer and closes on the next click elsewhere.
let current = null;

/**
 * Open a menu at a point, replacing any menu already open.
 * @param {{ host: HTMLElement, at: { x: number, y: number }, items: { label: string, detail?: string, action: () => void }[] }} options
 *   `at` is in host coordinates; an item's `detail` is a line in small text under its label.
 */
export function openMenu({ host, at, items }) {
  closeMenu();
  const el = document.createElement("div");
  el.className = "menu";
  el.setAttribute("role", "menu");
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "menu-item";
    button.setAttribute("role", "menuitem");
    button.textContent = item.label;
    if (item.detail) {
      const detail = document.createElement("span");
      detail.className = "menu-detail";
      detail.textContent = item.detail;
      button.append(detail);
    }
    button.addEventListener("click", () => {
      closeMenu();
      item.action();
    });
    el.append(button);
  }
  host.append(el);

  // Open toward the pointer's lower right, flipping back where the menu would leave the host.
  const x = at.x + el.offsetWidth > host.clientWidth ? at.x - el.offsetWidth : at.x;
  const y = at.y + el.offsetHeight > host.clientHeight ? at.y - el.offsetHeight : at.y;
  el.style.left = `${Math.max(0, Math.round(x))}px`;
  el.style.top = `${Math.max(0, Math.round(y))}px`;

  const dismiss = (event) => {
    if (!el.contains(event.target)) closeMenu();
  };
  const keys = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const buttons = [...el.querySelectorAll(".menu-item")];
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length;
      buttons[next].focus();
    }
  };
  addEventListener("pointerdown", dismiss, true);
  addEventListener("keydown", keys, true);
  addEventListener("resize", closeMenu);
  addEventListener("blur", closeMenu);
  current = {
    el,
    cleanup() {
      removeEventListener("pointerdown", dismiss, true);
      removeEventListener("keydown", keys, true);
      removeEventListener("resize", closeMenu);
      removeEventListener("blur", closeMenu);
    },
  };
  el.querySelector(".menu-item")?.focus({ preventScroll: true });
}

/** Close the open menu, if any. */
export function closeMenu() {
  if (!current) return;
  current.cleanup();
  current.el.remove();
  current = null;
}
