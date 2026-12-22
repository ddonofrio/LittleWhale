// The User View: the desktop LittleWhale opens on, for what a user comes to do. It holds the capabilities that are
// ready to use, each an icon with its name, as the icons of Advanced View are (desktop.css's `.icon`), and no other
// text. A capability's code is loaded when it is opened. One more capability is one more entry here.

/** Mini Coder's icon: a chat bubble that holds code. */
const miniCoderSvg = `<svg viewBox="0 0 64 64" aria-hidden="true">
    <path d="M12 8h40a6 6 0 0 1 6 6v28a6 6 0 0 1-6 6H30L18 58V48h-6a6 6 0 0 1-6-6V14a6 6 0 0 1 6-6Z" fill="#3B21A0" stroke="#BDAAF1" stroke-width="2" stroke-linejoin="round"/>
    <path d="m21 20-8 8 8 8M43 20l8 8-8 8" fill="none" stroke="#DDDDDD" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="m36 17-8 22" stroke="#3DDC84" stroke-width="3" stroke-linecap="round"/>
  </svg>`;

const CAPABILITIES = [
  {
    id: "mini-coder",
    label: "Mini Coder",
    svg: miniCoderSvg,
    open: () => import("/mini-coder.js").then(({ openMiniCoder }) => openMiniCoder()),
  },
];

/** Draw the User View in its desktop: its icons, and nothing else. */
export function renderUserView(host) {
  const view = document.createElement("div");
  view.className = "user-view";
  view.append(...CAPABILITIES.map(shortcut));
  host.replaceChildren(view);
}

function shortcut({ id, label, svg, open }) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon";
  button.dataset.capability = id;
  button.innerHTML = `${svg}<span></span>`;
  button.querySelector("span").textContent = label;
  button.addEventListener("click", () => open().catch((error) => console.warn(`LittleWhale: could not open ${label}.`, error)));
  return button;
}
