// What the page starts with: LittleWhale's desktops from left to right, the one shown first, and the control that goes
// between them. One more desktop is one more entry here, at its place in the row.
import { mountDesktopSwitcher } from "/desktop-switcher.js";
import { desktops } from "/desktops.js";
import { renderUserView } from "/user-view.js";

const DESKTOPS = [
  { id: "advanced", label: "Advanced View", render: () => import("/desktop.js") },
  { id: "user", label: "User View", render: renderUserView },
];
const FIRST = "user";

for (const entry of DESKTOPS) desktops.add(entry);
desktops.show(FIRST);
mountDesktopSwitcher();
