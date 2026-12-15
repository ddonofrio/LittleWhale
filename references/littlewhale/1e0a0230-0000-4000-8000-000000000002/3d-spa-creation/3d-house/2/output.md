# Answer
I wrote the design note on T-1, made 16 tickets under it (T-2 to T-17) and moved T-1 forward; it now waits for them. The design is one `index.html` that opens with a double click and draws the house with WebGL code written in the project, with no library, server or build step. Its logic is tested with `node --test`, which needs nothing installed. The tickets are eight development (T-2–T-9), six QA (T-10–T-15), one design check (T-16) and one README page (T-17). I didn't ask the Security Adviser, because the story takes no outside input, holds no secret and changes no permissions.

# On the board
Note on T-1 (note): Design note

Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.

Design:
- One page, `index.html` at the project root, opened from file:// with no server and no network: classic `<script src>` tags only (Chrome blocks ES module scripts from file://), no fetch, no CDN, no build step, no npm dependency. Drawn with plain WebGL written in the project (no 3D library to vendor, so no licence to carry).
- The house is data: `src/plan.js` describes four 5 m x 5 m rooms in a square (Hall behind the open front door, Living room beside it, Kitchen behind the Hall, Bedroom behind the Living room), walls 0.2 m thick and 2.7 m high, four inner doorways (Hall–Living room, Hall–Kitchen, Living room–Bedroom, Kitchen–Bedroom) about 1 m wide and 2.1 m high, one front door opening with its door panel swung back against the wall, one or two windows per room (sill at 0.9 m, top at 2.1 m, open frames), ceiling, sloped roof, floor, ground. It gives the solid boxes, and `roomAt(x, z)` answering a room name or `Outside`.
- `src/geometry.js` turns those boxes and the roof into coloured triangles with normals; `src/render.js` draws them with WebGL (perspective camera at eye height 1.6 m, one directional light, sky-coloured clear colour and haze/fog), fills the window and resizes with it, and reports when WebGL is missing.
- `src/movement.js` is pure: mouse movement turns yaw and pitch (pitch clamped short of straight up/down); W A S D and the arrow keys move at walking speed relative to where the person looks, on the ground plane; a box that starts at the floor (wall, sill, door panel) stops the person, who slides along it at an angle; a box above head height (lintel) does not; the person cannot walk past the edge of the ground.
- `src/main.js` wires it: Pointer Lock on a click on the overlay, keys only move while the mouse is captured, overlay states, the room name and help line.
- Every pure module works both as a classic browser script (sets a global) and under Node (`module.exports`), so it is tested with Node's built-in runner, `node --test`, with nothing to install. Rendering and Pointer Lock are met in the browser. AGENTS.md's test table is filled in: one file `node --test test/<name>.test.js`, every test `node --test`, end-to-end `none` (no runner).
- README.md is created: how to open the page, the keys, how to run the tests.

Parts (the project has only AGENTS.md and DEVELOPMENT.md today; all else is new):
- `index.html` (new): canvas, overlay, centre dot, room name, help line, failure box, styles.
- `src/plan.js`, `src/geometry.js`, `src/render.js`, `src/movement.js`, `src/main.js` (new).
- `test/*.test.js` (new): Node tests of plan, geometry and movement.
- `README.md` (new); `AGENTS.md` (test table rows only).

Not in this story: furniture, textures or images, doors that open and close, stairs or an upper floor, jumping or crouching, sound, touch or gamepad controls, mobile layout, saving where the person stood, lights that switch, any server, build step or npm dependency, an end-to-end test runner.

Opened: double-click `index.html` at the project root; it needs no server and no network. On first sight the house is already drawn, still, behind a dark see-through overlay holding the title, the main action and the keys.

Shows:
1. The overlay, centred: title, then the main action in large type, then three lines of keys; the cursor is a pointer over it.
2. The start: outside on the grass, a few steps in front of the house, facing the front door; from there the open front door, two front windows and the roof are seen.
3. The house: four rooms in a square: Hall behind the front door, Living room next to it, Kitchen behind the Hall, Bedroom behind the Living room. Doorways without doors join Hall–Living room, Hall–Kitchen, Living room–Bedroom and Kitchen–Bedroom, so one can walk a loop. The front door is open, its brown door swung back against the wall. Every room has one or two windows: open frames with a sill at waist height, seen through both ways, not walked through.
   Colours: outside walls white; roof dark red, sloped; ceiling inside white; floor light wood; ground green; sky light blue, fading into haze far away; Hall walls cream; Living room walls soft green; Kitchen walls warm yellow; Bedroom walls pale blue.
4. Walls stop the person; walking into a wall at an angle slides along it.
5. While walking: a small dot in the centre, the name of the room the person is in at the top left, one help line on a dark strip at the bottom. The view fills the window and resizes with it; text is light on dark.

Words:
- Tab title: `A small 3D house`
- Overlay: `A small 3D house` / `Click to walk in` / `Move: W A S D or arrow keys` / `Look: mouse` / `Free the mouse: Esc`
- Help line: `Move: W A S D or arrows · Look: mouse · Esc: free the mouse`
- Room names: `Outside`, `Hall`, `Living room`, `Kitchen`, `Bedroom`
- Paused overlay: `Paused` / `Click to walk on` / the same three key lines.
- Mouse refused: `The browser did not let the page take the mouse. Click again. If it still refuses, open the page in its own tab.`
- No mouse capture at all: `This browser cannot capture the mouse, so you cannot look around. Open the page in a recent Firefox, Chrome, Edge or Safari on a computer.`
- No WebGL: `This browser cannot draw the house: WebGL is off or missing. Open the page in a recent Firefox, Chrome, Edge or Safari, or turn on hardware acceleration in the browser's settings.`

States:
- Before the first click: the dimmed house and the overlay; the keys do nothing yet.
- Waiting: none; nothing loads, so the first picture appears at once.
- Walking (mouse captured): the overlay is gone, the cursor hidden; the dot, room name and help line show; the room name changes the moment the person steps through a doorway.
- Paused after Esc: the view stays where the person stopped; the overlay comes back with `Paused` / `Click to walk on`; the keys do not move the person.
- Failed, mouse refused: the overlay stays, with the refusal message in a red-tinted line under `Click to walk in`.
- Failed, no mouse capture at all: the overlay stays, with the no-capture message in its place of the action.
- Failed, no WebGL: no picture; a plain centred white box holds only the WebGL message.
Created T-2, development, "Describe the house as data", ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: The house's layout as data, which every other part reads. `src/plan.js` (new) has four 5 m × 5 m rooms in a square: Hall behind the front door, Living room beside it, Kitchen behind the Hall, Bedroom behind the Living room. Walls are 0.2 m thick and 2.7 m high. It also has the four inner doorways (Hall–Living room, Hall–Kitchen, Living room–Bedroom, Kitchen–Bedroom, about 1 m wide, 2.1 m high), the front door opening with its panel swung back against the wall, one or two windows per room (sill 0.9 m, top 2.1 m, open frames), floor, ceiling, sloped roof and ground. `roomAt(x, z)` gives the room name or `Outside`. The file sets a global in the browser (classic script, no ES module) and uses `module.exports` under Node. `test/plan.test.js` (new), run with Node's built-in runner. This ticket fills the three rows of the `AGENTS.md` test table: one file `node --test test/<name>.test.js`, every test `node --test`, end-to-end `none`. It creates `README.md` with how to run the tests (and the Node version needed for `node --test`), and only what is true so far.
Not touched: `DEVELOPMENT.md`, and the rest of `AGENTS.md` beyond the test table rows. No page, geometry, rendering or movement code.
Accepted when: `node --test` passes, and a test of the plan shows:
- the four rooms sit where the story puts them, with 0.2 m × 2.7 m walls;
- each inner doorway and the front door leave a gap of about 1 m with no floor-standing box in it, and only a lintel above 2.1 m;
- each room has 1–2 windows: solid below 0.9 m and above 2.1 m, open between;
- the door panel is against the wall, not in the opening;
- `roomAt` gives `Hall`, `Living room`, `Kitchen` and `Bedroom` inside each room, and `Outside` in front of the house and beyond it.
The AGENTS.md test table's three rows read `node --test test/<name>.test.js`, `node --test` and `none`; README.md says how to run the tests.
Created T-3, development, "Turn the plan into coloured, lit triangles", depends on T-2, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: The shapes the page will draw. `src/geometry.js` (new) turns the plan's boxes and roof into coloured triangles with normals; it is a classic browser script (sets a global) that also uses `module.exports` under Node. `test/geometry.test.js` (new).
Not touched: `src/plan.js`; `README.md` (nothing a person sees changes); `AGENTS.md`, `DEVELOPMENT.md`. No page, rendering or movement code.
Accepted when: `node --test` passes, and a test of geometry shows:
- every triangle has a unit normal pointing away from its solid;
- the roof faces slope from the eaves up to the ridge, and are dark red;
- outside wall faces are white, the ceiling white, the floor light wood, the ground green and the door panel brown;
- a wall face inside a room takes that room's colour: Hall cream, Living room soft green, Kitchen warm yellow, Bedroom pale blue. The Hall–Living room wall is cream on its Hall side and green on its Living room side.
Created T-4, development, "Draw the house on a page that opens with a double click", depends on T-2 and T-3, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: The first picture. `index.html` (new, at the project root): the canvas, the styles and the failure box, loading its scripts with classic `<script src>` tags only (no ES modules, no fetch, no CDN). `src/render.js` (new): WebGL drawing, a camera at 1.6 m eye height, one directional light, a sky-blue clear colour and haze, filling the window and following its size, and a report when WebGL is missing. `src/main.js` (new): only builds the geometry and draws one still view from the start spot. Any pure maths it gains, such as the camera matrices, gets its own Node tests. `README.md`: add how to open the page (double-click `index.html`, no server, no network) and the no-WebGL advice.
Not touched: `src/plan.js`, `src/geometry.js`, movement; no overlay, Pointer Lock or keyboard input yet; `AGENTS.md`, `DEVELOPMENT.md`.
Accepted when: - Double-clicking `index.html` at the project root opens it from file://, with no server and no network.
- The tab reads `A small 3D house`.
- The house is drawn at once from outside on the grass, a few steps in front of the house, facing the open front door. The brown door panel, two front windows, the dark red sloped roof and a light blue sky fading into haze are in view.
- Resizing the window resizes the view.
- With WebGL off (Firefox `webgl.disabled`), there is no picture, only a plain centred white box with the exact message: `This browser cannot draw the house: WebGL is off or missing. Open the page in a recent Firefox, Chrome, Edge or Safari, or turn on hardware acceleration in the browser's settings.`
- No console errors; `node --test` passes.
Created T-5, development, "Look with the mouse and move with the keys", ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Looking around and walking, as pure logic. `src/movement.js` (new; a classic browser script that sets a global and uses `module.exports` under Node) and `test/movement.test.js` (new).
Not touched: Every other file; `README.md`; `AGENTS.md`, `DEVELOPMENT.md`. No walls or collision yet.
Accepted when: `node --test` passes, and a test of movement shows:
- mouse moves turn yaw and pitch, and pitch stops short of straight up or down however far the mouse goes;
- W/↑, S/↓, A/←, D/→ move forward, back, left and right relative to the direction the person faces, at walking speed;
- looking up or down while walking keeps the person on the ground;
- two keys at once are no faster than one.
Created T-6, development, "Stop the person at walls and at the edge of the ground", depends on T-2 and T-5, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Walls that stop the person. It goes in `src/movement.js` and `test/movement.test.js`, using the plan's boxes: a box that starts at the floor (wall, sill, door panel) stops the person, who slides along it at an angle; a box above head height (lintel) does not; the person cannot walk past the edge of the ground.
Not touched: `src/plan.js`, `src/geometry.js`, `src/render.js`, `src/main.js`, `index.html`; `README.md`; `AGENTS.md`, `DEVELOPMENT.md`.
Accepted when: `node --test` passes, and a test of movement with the plan's boxes shows:
- walking straight into a wall stops the person short of it;
- walking into it at an angle slides along it;
- sills, the wall under a window and the door panel stop the person, but a lintel above head height does not;
- every doorway and the front door can be walked through;
- the person stops at the edge of the ground;
- one long frame (a big time step) does not carry the person through a 0.2 m wall.
Created T-7, development, "Walk through the house with the mouse captured", depends on T-2, T-4, T-5, and T-6, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Walking through the house in the page.
- `src/main.js`: Pointer Lock on a click on the overlay; keys move the person only while the mouse is captured; a frame loop using movement; the overlay's states (before the first click, walking, paused after Esc).
- `index.html`: the overlay, the centre dot and the help line.
- `README.md`: add the keys and "click to walk in".
Not touched: `src/plan.js`, `src/geometry.js`, `src/render.js`, `src/movement.js`; the room name and the mouse-capture failure messages; `AGENTS.md`, `DEVELOPMENT.md`.
Accepted when: - Double-clicking `index.html` shows the still, dimmed house behind a dark see-through overlay holding `A small 3D house`, a large `Click to walk in` and the three key lines `Move: W A S D or arrow keys`, `Look: mouse`, `Free the mouse: Esc`. The cursor is a pointer over it, and the keys do nothing yet.
- A click hides the overlay and the cursor, and shows a small dot in the centre and `Move: W A S D or arrows · Look: mouse · Esc: free the mouse` on a dark strip at the bottom.
- The mouse looks around and the keys walk. The person can go through the front door and around the loop Hall → Living room → Bedroom → Kitchen → Hall. Walls stop the person and sliding works.
- Esc keeps the view and brings back `Paused` / `Click to walk on` / the three key lines; the keys then do nothing. A click resumes.
- `node --test` passes; README.md names the keys and how to start walking.
Created T-8, development, "Show the name of the room the person is in", depends on T-2 and T-7, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: The room name at the top left, light on dark, from `roomAt` in `src/plan.js`. It goes in `src/main.js` and `index.html`; `README.md` mentions it.
Not touched: `src/plan.js`, `src/movement.js`, `src/render.js`, `src/geometry.js`; the overlay states and the mouse-capture failure messages; `AGENTS.md`, `DEVELOPMENT.md`.
Accepted when: After double-clicking `index.html` and clicking:
- the top left reads `Outside`;
- it changes to `Hall` the moment the person steps through the front door, then to `Living room`, `Bedroom` and `Kitchen` as each doorway is crossed;
- it reads `Outside` again on the way back out.
`node --test` passes; README.md mentions the room name.
Created T-9, development, "Tell the person when the mouse cannot be captured", depends on T-7, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: The two mouse-capture failures, in `src/main.js` and `index.html`: the browser refusing the mouse (a red-tinted line under `Click to walk in`), and a browser with no mouse capture at all (the message in place of the action). `README.md`: add what to do when the mouse is refused.
Not touched: The other overlay states, the room name, and the modules `src/plan.js`, `src/geometry.js`, `src/render.js`, `src/movement.js`; `AGENTS.md`, `DEVELOPMENT.md`.
Accepted when: - In Chrome, press Esc and click again at once. The browser refuses, and the overlay stays, showing the exact message `The browser did not let the page take the mouse. Click again. If it still refuses, open the page in its own tab.` in a red-tinted line under `Click to walk in`. Clicking again later walks.
- With `requestPointerLock` missing (an iPhone's Safari, or removed from `Element.prototype` before `main.js` runs), the overlay shows the exact message `This browser cannot capture the mouse, so you cannot look around. Open the page in a recent Firefox, Chrome, Edge or Safari on a computer.` instead of the action.
- Both checks start from a double-click on `index.html`.
- `node --test` passes; README.md says what to do when the mouse is refused.
Created T-10, qa, "Open the page with a double click and see the house", depends on T-2, T-3, and T-4, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Checks that the page opens from a file with no server and draws the house from where the person starts.
Not touched: The overlay and walking, walls, the room name, the error messages: other checks own them.
Accepted when: A person double-clicks `index.html` with no network. The tab reads `A small 3D house`, and the house is drawn from the grass in front of it: the open front door, two front windows and the sloped roof, under the sky. The picture fills the window and still fills it after the window is resized.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-11, qa, "Tell the person when the browser cannot draw the house", depends on T-4, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Checks the "no WebGL" state.
Not touched: Everything else of the story: other checks own it.
Accepted when: The person opens the page in a browser with WebGL or hardware acceleration turned off. There is no picture, only a centred white box with the message `This browser cannot draw the house: WebGL is off or missing. Open the page in a recent Firefox, Chrome, Edge or Safari, or turn on hardware acceleration in the browser's settings.`
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-12, qa, "Take the mouse to look around, walk with the keys, pause with Esc", depends on T-2, T-3, T-4, T-5, and T-7, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Checks the states before the first click, walking and paused; looking with the mouse; moving with W A S D and the arrow keys.
Not touched: Walls and the edge of the ground, the room name, the mouse being refused: other checks own them.
Accepted when: At first the house is dimmed behind the overlay and the keys do nothing. One click takes the mouse: the overlay goes, the cursor hides, and a centre dot and the help line appear. The mouse turns the view, and W A S D and the arrow keys move. Esc gives the mouse back: the view stays, the overlay comes back reading `Paused` / `Click to walk on`, and the keys do nothing. A click carries on from the same spot.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-13, qa, "Walk in and around the house without passing through walls", depends on T-2, T-5, T-6, and T-7, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Checks that walls stop the person, angled walking slides along them, the tops of doorways do not stop anyone, and the edge of the ground stops the person.
Not touched: The overlay states and the room name: other checks own them.
Accepted when: While walking, the person goes in through the open front door and round all four rooms through the four inner doorways. The tops of the doorways never stop them. Walking straight into a wall stops them; walking into it at an angle slides them along it. Windows can be seen through from both sides but not walked through. Walking outward on the grass stops at the edge of the ground.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-14, qa, "Show the name of the room the person is in", depends on T-2, T-7, and T-8, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Checks the room name in the top left.
Not touched: Walls and the error messages: other checks own them.
Accepted when: While walking, the top left reads `Outside` at the start and `Hall` once through the front door. It then reads `Living room`, `Kitchen` or `Bedroom` as each doorway is crossed, and `Outside` again on leaving.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-15, qa, "Tell the person when the mouse cannot be taken", depends on T-7 and T-9, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Checks the "mouse refused" and "no capture" states.
Not touched: The WebGL message and walking: other checks own them.
Accepted when: If the browser refuses the mouse on a click, the overlay stays with the red-tinted line `The browser did not let the page take the mouse. Click again. If it still refuses, open the page in its own tab.`, and a later click can still take the mouse (one way to see this may be clicking again right after Esc in Chrome). In a browser that cannot take the mouse at all (for example an iPhone's Safari, or with `requestPointerLock` removed from `Element.prototype` before the page's scripts run), the overlay shows `This browser cannot capture the mouse, so you cannot look around. Open the page in a recent Firefox, Chrome, Edge or Safari on a computer.` where `Click to walk in` was.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-16, design, "Check what a person sees and reads of the house page", depends on T-3, T-4, T-7, T-8, and T-9, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Checks what a person sees and reads on `index.html`, against the design note's Opened, Shows, Words and States lines on T-1: the overlay, the start view, the house and its colours, the centre dot, the room name, the help line, and the paused and failed states.
Not touched: The rest of the story: movement and wall behaviour beyond what is seen, the Node tests, README.md, AGENTS.md, DEVELOPMENT.md.
Accepted when: Opened by a double-click on `index.html` at the project root, with no server and no network, a person sees what T-1's design note says:
- Shows: the centred overlay (title, large main action, three key lines, pointer cursor over it); the start outside on the grass facing the open front door with two front windows and the roof in view; four rooms in a square joined by four doorways; the brown front door swung back against the wall; windows with a sill at waist height seen through both ways; colours: outside walls white, roof dark red and sloped, ceiling white, floor light wood, ground green, sky light blue fading into haze, Hall cream, Living room soft green, Kitchen warm yellow, Bedroom pale blue; while walking a small centre dot, the room name at the top left and one help line on a dark strip at the bottom, text light on dark; the view fills the window and resizes with it.
- Words, exactly: tab `A small 3D house`; overlay `A small 3D house` / `Click to walk in` / `Move: W A S D or arrow keys` / `Look: mouse` / `Free the mouse: Esc`; help line `Move: W A S D or arrows · Look: mouse · Esc: free the mouse`; room names `Outside`, `Hall`, `Living room`, `Kitchen`, `Bedroom`; paused `Paused` / `Click to walk on`; the mouse-refused, no-capture and no-WebGL messages as written in the note.
- States: before the first click the house is dimmed behind the overlay; no waiting state; walking hides the overlay and cursor; paused after Esc keeps the view and brings back the paused overlay; mouse refused shows a red-tinted line under `Click to walk in`; no capture shows its message in place of the action; no WebGL shows only a plain centred white box with its message.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-17, docs, "Present the whole house walk in the README", depends on T-2, T-4, T-7, T-8, and T-9, ended in todo:
Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: `README.md` as one page that presents the whole story, which T-2, T-4, T-7, T-8 and T-9 each add a piece to: what the page is (a small four-room house to walk through), how to open it (double-click `index.html`, no server, no network, no install), the keys and the mouse (click to walk in, W A S D or arrows, mouse to look, Esc to free the mouse), the rooms and the room name, what to do when the mouse is refused or WebGL is missing, and how to run the tests (`node --test`, the Node version needed).
Not touched: All code and tests (`index.html`, `src/`, `test/`), `AGENTS.md`, `DEVELOPMENT.md`.
Accepted when: A person who reads only README.md can open the page with a double click, start walking, look around, move in and out of the rooms, free the mouse, know what to do when the mouse is refused or the house cannot be drawn, and run the tests; every key, word and step it names matches what the page and `node --test` really do.
Note on T-1 (note): The design note is on T-1. Development tickets: T-2 (plan data, AGENTS.md test table, README), T-3 (geometry), T-4 (page and WebGL picture), T-5 (look and move), T-6 (walls and ground edge), T-7 (Pointer Lock, overlay, pause), T-8 (room name), T-9 (mouse-capture failures). QA checks: T-10 to T-15. Design check: T-16. Docs (README as one page): T-17. No Security Adviser: the story takes no outside input, holds no secret and changes no permissions.
Moved T-1 from refinement to in-progress

# Files
No file added, changed or deleted.
