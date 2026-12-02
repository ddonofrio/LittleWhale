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
