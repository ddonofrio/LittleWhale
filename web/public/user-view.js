// The User View: the desktop LittleWhale opens on, for what a user comes to do. It holds a welcome, the capabilities
// that are ready to use, each a shortcut with what it is for, and the way to Advanced View, where everything they are
// made of is. A capability's code is loaded when it is opened. One more capability is one more entry here.
import { desktops } from "/desktops.js";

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
    detail: "A lightweight coding assistant for models that run on your own computer. An ordinary one will do: no expensive machine needed.",
    svg: miniCoderSvg,
    open: () => import("/mini-coder.js").then(({ openMiniCoder }) => openMiniCoder()),
  },
];

/** Draw the User View in its desktop. */
export function renderUserView(host) {
  host.innerHTML = `
    <div class="user-view">
      <header class="user-view-head">
        <h1>Welcome to LittleWhale</h1>
        <p>This is your User View, the place to start from.</p>
      </header>
      <div class="user-view-content"></div>
      <p class="user-view-more">Everything you can build and run is one desktop to the left. <button type="button" class="form-button">Go to Advanced View</button></p>
    </div>`;
  host.querySelector(".user-view-content").append(...CAPABILITIES.map(shortcut));
  host.querySelector(".user-view-more button").addEventListener("click", () => desktops.show("advanced"));
}

function shortcut({ id, label, detail, svg, open }) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "capability";
  button.dataset.capability = id;
  button.innerHTML = `${svg}<strong></strong><span></span>`;
  button.querySelector("strong").textContent = label;
  button.querySelector("span").textContent = detail;
  button.addEventListener("click", () => open().catch((error) => console.warn(`LittleWhale: could not open ${label}.`, error)));
  return button;
}
