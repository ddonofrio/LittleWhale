// Icons in the views of My Little Whale and its windows: a large glyph above a label, selected by a click and
// opened by a double click or Enter, like icons on the desktop.

/** A list item holding one icon button; `svg` is its glyph's markup. */
export function iconItem({ label, svg, className = "" }) {
  const li = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = `finder-item ${className}`.trim();
  button.innerHTML = `${svg}<span class="finder-label"></span>`;
  button.querySelector(".finder-label").textContent = label;
  li.append(button);
  return li;
}

/** A click selects the icon (and no other in its list); a double click or Enter runs `action`. */
export function onOpen(button, action) {
  button.addEventListener("click", () => {
    for (const other of button.closest("ul").querySelectorAll(".finder-item.selected")) other.classList.remove("selected");
    button.classList.add("selected");
  });
  button.addEventListener("dblclick", action);
  button.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    action();
  });
}

const DRAG_THRESHOLD = 4;

/**
 * Dragging an icon moves it among the icons of its list that match `selector`; the others, such as an Add icon,
 * stay where they are. When a drag ends, `onDrop` gets the ids of the matching icons, from their `data-id`, in
 * their new order. The click that ends a drag does not open the icon.
 */
export function makeReorderable(button, li, selector, onDrop) {
  const list = () => li.parentElement;
  button.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const start = { x: event.clientX, y: event.clientY };
    const rect = button.getBoundingClientRect();
    const grab = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    let dragging = false;
    button.setPointerCapture(event.pointerId);

    const move = (e) => {
      if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_THRESHOLD) return;
      dragging = true;
      button.classList.add("dragging");
      const target = [...list().querySelectorAll(selector)].find((other) => {
        if (other === button) return false;
        const r = other.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      });
      if (target) {
        const targetLi = target.parentElement;
        const siblings = [...list().children];
        targetLi[siblings.indexOf(targetLi) < siblings.indexOf(li) ? "before" : "after"](li);
      }
      button.style.transform = "";
      const now = button.getBoundingClientRect();
      button.style.transform = `translate(${e.clientX - grab.x - now.left}px, ${e.clientY - grab.y - now.top}px)`;
    };
    const end = () => {
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerup", end);
      button.removeEventListener("pointercancel", end);
      if (!dragging) return;
      button.classList.remove("dragging");
      button.style.transform = "";
      button.addEventListener("click", (e) => e.stopImmediatePropagation(), { capture: true, once: true });
      onDrop([...list().querySelectorAll(selector)].map((item) => item.dataset.id));
    };
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerup", end);
    button.addEventListener("pointercancel", end);
  });
}
