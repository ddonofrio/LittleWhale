# User View shows icons and nothing else

User View opened with a welcome heading, a line under it, Mini Coder as a card with a paragraph, and a sentence with a button to Advanced View. The maintainer wanted none of that text: a desktop shows icons.

[`user-view.js`](../../web/public/user-view.js) now draws only its capabilities, each an icon with its name, with the same `.icon` style as the icons of Advanced View, laid out from the top left. No description is shown, not even as a tooltip: what a capability is for is in the user guide. The way to Advanced View is the switcher at the top of the page, as it was. The styles of the welcome, the card, and the sentence were removed from [`desktop.css`](../../web/public/desktop.css).

[`desktops.e2e.mjs`](../../web/tests/e2e/desktops.e2e.mjs) recognises User View by its Mini Coder icon and checks that the desktop holds no other text.
