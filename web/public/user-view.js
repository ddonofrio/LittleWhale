// The User View: the desktop LittleWhale opens on, for what a user comes to do. It is a shell: a welcome, and the
// content region (`.user-view-content`) where its capabilities go. While that region is empty, desktop.css shows the
// note under it instead, which leads to Advanced View.
import { desktops } from "/desktops.js";

/** Draw the User View in its desktop. */
export function renderUserView(host) {
  host.innerHTML = `
    <div class="user-view">
      <header class="user-view-head">
        <h1>Welcome to LittleWhale</h1>
        <p>This is your User View, the place to start from.</p>
      </header>
      <div class="user-view-content"></div>
      <div class="user-view-empty">
        <p>There is nothing here yet. Everything you can build and run is in Advanced View, one desktop to the left.</p>
        <button type="button" class="form-button">Go to Advanced View</button>
      </div>
    </div>`;
  host.querySelector(".user-view-empty button").addEventListener("click", () => desktops.show("advanced"));
}
