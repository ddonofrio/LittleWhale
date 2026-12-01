# Add the Locations sidebar to the My Little Whale window

- The My Little Whale window now shows a sidebar modeled on the macOS Finder's, built by [`web/public/my-little-whale.js`](../../web/public/my-little-whale.js). Its **Locations** section lists Providers, Models, Prompts, Agents, Tools, Harnesses, Workflows, and Logs, each with a line icon; the heading collapses the list, and the arrow keys move between locations.
- Selecting a location shows its name in the view beside the sidebar. The views are empty for now.
- Desktop icons can now fill their window: an icon's `render` function in [`web/public/desktop.js`](../../web/public/desktop.js) receives the window body when the icon opens.
- A window bar now shows its icon's image, the app icon for My Little Whale, in place of the small diamond ([`web/public/window.js`](../../web/public/window.js)); windows opened without an icon keep the diamond.
