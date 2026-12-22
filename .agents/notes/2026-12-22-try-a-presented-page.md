# Try a presented page in the conversation

An HTML file an agent handed over with `present` showed as a card that opened its source, so a user had to find the file and open it elsewhere. It now runs in the journal as soon as it is presented, for [issue 31](https://github.com/ddonofrio/littlewhale/issues/31).

- [`run-shown.js`](../../web/public/run-shown.js) holds what a harness shows (files, charts, pages), moved out of [`run-view.js`](../../web/public/run-view.js) so that every chat of a run can use it. A presented page is read from the file on disk and drawn in the same frame as a `render_html` page, with the same sandbox; the model does not write the page again. Every presented file has **Download** and **Open folder**; a page also has its name, which opens it in a tab, and **Copy code**.
- [`live-thread.js`](../../web/public/live-thread.js) draws the journal without taking kept entries out of the page. The journal replaced all its children at every change, and a frame that leaves the page loads its document again, so a game would have started over at each message. What the user is in also keeps its place on the screen when messages enter above it.
- `GET /api/runs/<id>/page?message=<m>&file=<n>` in [`runs-api.mjs`](../../web/runs-api.mjs) sends the page as `text/html` whose policy sandboxes it, so a tab of its own is as closed as the frame. The server decides at each read whether the code reaches the network.
- `POST /api/runs/<id>/folder` opens the file manager through [`file-manager.mjs`](../../web/file-manager.mjs). A request names a message and a file's place in it, never a path. It is answered only for LittleWhale's own page, by its `Origin`, and only opens something when the browser is on the same computer; otherwise the page gives the folder's path to copy. macOS and Windows show the file selected in its folder, because opening a folder on macOS runs it when it is an application, and an agent can make one.

The sandbox still denies `localStorage`, so a game that saves scores keeps them only when its downloaded file is opened. A page made of several files does not find the others in the preview. The other routes that change something still check no `Origin`.

[`presented.e2e.mjs`](../../web/tests/e2e/presented.e2e.mjs) covers it in a real browser with the engine's scripted model.
