# Answer
I moved T-1 on to In progress after writing the design note and creating 17 tickets under it: eight development tickets (T-2 to T-9), seven QA checks (T-10 to T-16), a design check (T-17) and a README page (T-18).

# On the board
Note on T-1 (note): Design note

Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Design: One `index.html` at the root, opened as file://; every script is a classic `<script src>` tag beside it (no ES modules, no fetch, no network).
- three.js is vendored as `vendor/three.min.js` (r149, the last release whose classic build loads without modules) with its MIT `LICENSE` kept beside it (AGENTS.md licence rule).
- `src/plan.js` holds the building as data, no DOM: three floors of one plan (a hall, rooms A, B, C off it through open doorways, a stairwell with one switchback flight per level), walls, railings and steps as boxes.
- `src/walk.js` holds walking as pure functions: a step of movement that stops at walls and slides along them, the eye height that follows the steps, staying inside the building, and the label of where the person is.
- `src/scene.js` builds the three.js meshes, floor colours, signs, numbers and lamps from the plan; `src/main.js` wires pointer lock, keys, the card and its states, and the render loop.
- Tests: `plan.js` and `walk.js` set a global in the page and `module.exports` under Node, and are tested with Node's built-in runner (`node --test`); end-to-end: none, the page is checked by opening it in a browser. The AGENTS.md test table is filled in with these.
- `README.md` says how to open the page and the controls.
Parts: all new, the project has only AGENTS.md and DEVELOPMENT.md: `index.html`, `vendor/three.min.js`, `vendor/LICENSE`, `src/plan.js`, `src/walk.js`, `src/scene.js`, `src/main.js`, `test/` (Node tests), `README.md`, and the test table in `AGENTS.md` (lines 18-22).
Not in this story: doors that open or close, furniture, jumping or flying, touch or mobile controls (only a message), lifts, sound, saving the person's place, grounds outside the building, a server, a build step or a package manager.
Opened: double click `index.html` at the project root (file://). Click the card to capture the mouse (pointer lock); Esc lets go and brings the card back.
Shows:
1. While loading: a dark page with "Loading the building…" in the centre.
2. The start card over the dimmed building: title, one line, the controls, the action.
3. The first view: the Floor 1 hall at eye height, the stairs ahead on the right, a doorway to the left.
4. While walking, only: a small white "+" crosshair with a dark outline in the centre; the place at top left (e.g. "Floor 1 · Hall"), changing at each doorway and on the stairs; "Esc to pause" in faint text at bottom left.
5. The building: every floor has the same plan, a hall with Room A, Room B, Room C off it through open doorways, and a stairwell at one end with one switchback flight per level, light steps with a darker front edge and a handrail; walking onto a step lifts the person. Floor colours on floor and wall trims: Floor 1 sand, Floor 2 sage green, Floor 3 sky blue; a large "1", "2", "3" painted on the stairwell wall at each landing; a sign "Room A"/"Room B"/"Room C" over each doorway, each room its own wall shade within the floor's colour; soft even light from above, one ceiling lamp per room, windows showing plain sky.
Like: white text on a dark see-through card, in the system sans-serif font.
Words:
- Tab title: "Building walk-through"
- Card title: "A building to walk through"; line: "Three floors, joined by stairs."
- Controls: "Move: W A S D or arrow keys", "Look: mouse", "Run: hold Shift", "Stairs: walk onto them", "Pause: Esc"
- Action: "Click to start"; after a pause the title is "Paused" and the action "Click to continue".
- Place: "Floor 1 · Hall", "Floor 2 · Room B", on the stairs "Stairs · Floors 1–2".
- Hint: "Esc to pause".
States:
- Loading: "Loading the building…" in the card; the action appears only when the building is ready.
- Paused (Esc, window loses focus, tab changes): the card comes back over the still, dimmed view with "Paused" and "Click to continue"; place and facing are kept; keys do nothing.
- Mouse not captured: under the action, "The mouse was not captured. Click again."
- No WebGL (failed): the card has no action and reads "This browser cannot show 3D: WebGL is off or not supported. Open this file in a recent Chrome, Firefox, Edge or Safari, or turn on hardware acceleration in its settings."
- A file missing (failed): "The building could not load. Keep index.html with the files beside it and open it again."
- No mouse (touch screen): "This page needs a mouse and keyboard."
- Wall: the person stops just short of it and slides along it at an angle; no message; doorways wide enough to pass without catching.
- Edge: outer walls, windows and stairwell railings are solid; the stairs are the only way between floors; the person cannot fall or leave the building.

Security Adviser not asked: the story takes no input from outside but the person's own mouse and keys, holds no secret, and changes no permission.
Created T-2, development, "Describe the three-floor building as data", ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: The building as plain data, with no page: three floors with the same plan. Each floor has a hall, Rooms A, B and C off it through open doorways, and a stairwell with one switchback flight per level. Walls, railings and steps are boxes, and each area has a name. Files: `src/plan.js` (sets a global in the page and `module.exports` under Node), a test file in `test/`, and the `AGENTS.md` test table, which gets: one test file `node --test test/<file>.test.js`, every test `node --test`, end-to-end `none`.
Not touched: `DEVELOPMENT.md` and the rest of `AGENTS.md`. No page, no three.js, no README yet.
Accepted when: `node --test` passes, and a test of the plan shows: three floors, each with the same hall, Rooms A–C and stairwell; each doorway as an open gap in the hall wall; each flight's steps rising evenly from one floor's level to the next; the outer walls and stairwell railings closed all round. The `AGENTS.md` test table names the three commands (one test file, every test, end-to-end `none`).
Evidence: Project Reader: the project holds only AGENTS.md and DEVELOPMENT.md; the AGENTS.md test table (lines 18-22) is still "(to be filled in)".
Created T-3, development, "Stop the person at walls and let them slide along", depends on T-2, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: A movement step in `src/walk.js` (a global in the page, `module.exports` under Node), with a test file in `test/`. The person stops just short of any wall, window or railing and slides along it when meeting it at an angle. Open doorways let the person through.
Not touched: `src/plan.js` (only read), the page.
Accepted when: `node --test` passes, and a test of the movement step shows: walking straight at a wall stops just short of it; walking at it at an angle slides along it; every doorway can be walked through, centred or a little off-centre, without catching; no step goes through an outer wall or a stairwell railing.
Created T-4, development, "Lift the person up and down the stairs", depends on T-2 and T-3, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: In `src/walk.js`, an eye height that follows the step under the person, up and down each flight. The stairs are the only way between floors, and the person never falls or leaves the building.
Not touched: The wall stops from T-3, the place label, the page.
Accepted when: `node --test` passes, and a test shows: climbing the flight from Floor 1 rises step by step to Floor 2's eye height, and walking back down returns to Floor 1; Floor 3 is reached the same way; a person anywhere outside a flight keeps their floor's eye height, even beside the stairwell opening.
Created T-5, development, "Name the place where the person stands", depends on T-2 and T-4, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: In `src/walk.js`, the label of where the person is: "Floor 1 · Hall", "Floor 2 · Room B", and "Stairs · Floors 1–2" on a flight.
Not touched: Movement, eye height, the page.
Accepted when: `node --test` passes, and a test shows the right label for a point in every hall and room on every floor, "Stairs · Floors 1–2" or "Stairs · Floors 2–3" on each flight, and the label changing as a point crosses a doorway.
Created T-6, development, "Open the page on the Floor 1 hall, or say why it cannot", depends on T-2, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: What a person sees on opening the page: `index.html` with tab title "Building walk-through" and classic `<script src>` tags only (no ES modules, no fetch, no network); `vendor/three.min.js` (three.js r149, the last classic build) with its MIT licence kept as `vendor/LICENSE`; `src/scene.js` building from `src/plan.js` the walls, floors, light steps with a darker front edge, handrails, floor colours on floors and wall trims (Floor 1 sand, Floor 2 sage green, Floor 3 sky blue), and soft even light from above; `src/main.js` loading the building, rendering the first view, and showing the card (white text on a dark see-through card, system sans-serif) while loading or after a failure; a new `README.md` saying how to open the page.
Not touched: `src/plan.js`, `src/walk.js`. No start action, mouse capture or movement yet.
Accepted when: A person double-clicks `index.html` at the project root (file://, no server) and sees "Loading the building…" in the centre of a dark page, then the Floor 1 hall at eye height: stairs ahead on the right, a doorway to the left, sand trims. The failure messages show, each with no action: with WebGL off, "This browser cannot show 3D: WebGL is off or not supported. Open this file in a recent Chrome, Firefox, Edge or Safari, or turn on hardware acceleration in its settings."; with `vendor/three.min.js` moved away, "The building could not load. Keep index.html with the files beside it and open it again."; on a touch screen, "This page needs a mouse and keyboard." `README.md` says how to open the page.
Created T-7, development, "Capture the mouse from the start card and pause with Esc", depends on T-6, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: The start card over the dimmed building in `src/main.js` and `index.html`: "A building to walk through", "Three floors, joined by stairs.", "Pause: Esc", and "Click to start" shown only once the building is ready. Clicking captures the mouse (pointer lock) and hides the card. Esc, leaving the window or changing tab brings back "Paused" and "Click to continue". If the capture is refused, "The mouse was not captured. Click again." appears under the action. The README gains how to start and pause.
Not touched: `src/scene.js`, `src/walk.js`, `src/plan.js`. No moving or looking yet.
Accepted when: A person double-clicks `index.html` and sees the card over the dimmed hall with "A building to walk through", "Three floors, joined by stairs.", "Pause: Esc" and "Click to start". A click hides the card and captures the mouse. Esc, another tab or another window brings back "Paused" / "Click to continue" over the still view, and a click continues. A refused capture shows "The mouse was not captured. Click again." under the action. `README.md` says how to start and pause.
Created T-8, development, "Walk and look through the building", depends on T-3, T-4, T-5, and T-7, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: In `src/main.js` (and `index.html` for what is on screen while walking): movement with W A S D or the arrow keys through the step from `src/walk.js`, mouse look, run with Shift, and eye height on the stairs; while walking only, a white "+" crosshair with a dark outline in the centre, the place at top left, and a faint "Esc to pause" at bottom left; the lines "Move: W A S D or arrow keys", "Look: mouse", "Run: hold Shift" and "Stairs: walk onto them" added to the card and to the README.
Not touched: `src/plan.js`, `src/walk.js` (used as they are), `src/scene.js`.
Accepted when: A person double-clicks `index.html`, clicks the card, and can walk (W A S D or arrows), look (mouse) and run (Shift); stops at walls and slides along them; goes into each room as the label changes to "Floor 1 · Room A" and so on; climbs through "Stairs · Floors 1–2" to "Floor 2 · Hall" with sage trims, goes on to Floor 3, and comes back down. They can never fall or leave the building. While walking they see only the crosshair, the place at top left and "Esc to pause" at bottom left. While paused, keys do nothing, and on continuing the place and facing are kept. The card and `README.md` list the controls.
Created T-9, development, "Paint the signs, floor numbers, lamps and windows", depends on T-6 and T-8, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: In `src/scene.js`: a "Room A"/"Room B"/"Room C" sign over each doorway; each room its own wall shade within its floor's colour; a large "1", "2" or "3" on the stairwell wall at each landing; one ceiling lamp per room; windows showing plain sky. The README is kept true if it describes the building.
Not touched: `src/plan.js`, `src/walk.js`, the card and controls in `src/main.js`.
Accepted when: A person double-clicks `index.html`, clicks to start and walks around. They see a sign over each doorway, a different wall shade and a lamp in each room, and sky in the windows. They see "1", "2" and "3" at the landings as they climb. Windows still stop the person.
Created T-10, qa, "Check: open the page on the Floor 1 hall, or say why it cannot", depends on T-2 and T-6, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: Checks opening `index.html`, loading, the first view, and the failure messages.
Not touched: Mouse capture and pause, walking, walls, stairs, place label, signs and lamps.
Accepted when: The person double clicks `index.html` with no server and no network. The tab says "Building walk-through". A dark page says "Loading the building…", then the Floor 1 hall shows at eye height, with stairs ahead on the right and a doorway on the left. Without WebGL, a message shows with no action. If a file beside it is missing, the page says "The building could not load. Keep index.html with the files beside it and open it again."; on a touch screen it says "This page needs a mouse and keyboard."
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-11, qa, "Check: capture the mouse from the start card and pause with Esc", depends on T-6 and T-7, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: Checks the start card, pointer lock, the Paused state, and the refused-capture line.
Not touched: Loading and failures, walking, walls, stairs, place label, signs and lamps.
Accepted when: The card shows over the dimmed building with "A building to walk through", "Three floors, joined by stairs." and the controls. "Click to start" appears only once the building is ready, and a click captures the mouse. Esc, leaving the window or changing tab lets the mouse go and brings back "Paused" / "Click to continue". The place and facing are kept, and keys do nothing. A refused capture says "The mouse was not captured. Click again."
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-12, qa, "Check: walk and look through the building", depends on T-7 and T-8, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: Checks moving with keys, looking with the mouse, running, the crosshair and the hint.
Not touched: Walls, stairs, place label, signs and lamps, loading, pause.
Accepted when: Once the mouse is captured, the person moves with W A S D or the arrow keys, looks with the mouse and goes faster holding Shift. A white "+" with a dark outline and a faint "Esc to pause" at bottom left show only while walking.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-13, qa, "Check: stop at walls and slide along them", depends on T-2, T-3, and T-8, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: Checks walls, doorways and the building's edges while walking.
Not touched: Stairs, place label, signs and lamps, the card, loading.
Accepted when: Walking into a wall, the person stops just short of it and slides along it when walking at an angle. They pass through the open doorways into Room A, B and C. Outer walls, windows and railings stop them, so they can never fall or leave the building.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-14, qa, "Check: go up and down the stairs between floors", depends on T-2, T-3, T-4, and T-8, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: Checks eye height on steps, and the stairs as the only way between floors.
Not touched: Walls in rooms, place label, signs and lamps, the card, loading.
Accepted when: Walking onto the stairs, the person's eye rises step by step up each switchback flight to Floor 2 and Floor 3, and goes down the same way back to Floor 1. There is no other way between floors.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-15, qa, "Check: name the place where the person stands", depends on T-2, T-4, T-5, and T-8, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: Checks the place label at top left.
Not touched: Walls, signs and lamps, the card, loading.
Accepted when: While walking, the top left reads "Floor 1 · Hall". It changes on passing a doorway (for example "Floor 2 · Room B") and on the stairs ("Stairs · Floors 1–2").
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-16, qa, "Check: signs, floor numbers, lamps and windows", depends on T-6, T-8, and T-9, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: Checks signs, room shades, landing numbers, lamps, sky windows, steps, handrails and floor trims.
Not touched: Walking rules, stairs height, place label, the card, loading, failures.
Accepted when: Walking through each floor, the person sees "Room A/B/C" over the doorways, each room in its own wall shade with one lamp, and windows showing sky. They see "1", "2" and "3" at the landings, light steps with a darker front edge and a handrail. The trims are sand on Floor 1, sage green on Floor 2 and sky blue on Floor 3.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-17, design, "Check what a person sees of the building walk-through", depends on T-6, T-7, T-8, and T-9, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: Checks what a person sees and reads on the page, against the design note's Opened, Shows, Words and States lines on T-1: the loading page, the start and Paused card, the first view, the crosshair, place label and hint while walking, the building's look (floor colours, steps, handrails, signs, landing numbers, room shades, lamps, sky windows), and the failure messages.
Not touched: The walking rules and their tests (`src/plan.js`, `src/walk.js`), the README, AGENTS.md and DEVELOPMENT.md.
Accepted when: A person who double clicks `index.html` (file://, no server) sees what the design note's Shows says, in its order; reads each label and message exactly as its Words says (tab "Building walk-through", "A building to walk through", "Three floors, joined by stairs.", the five control lines, "Click to start", "Paused" / "Click to continue", "Floor 1 · Hall", "Stairs · Floors 1–2", "Esc to pause"); and meets each of its States (loading, paused, mouse not captured, no WebGL, a file missing, no mouse, wall, edge) as it describes, in white text on a dark see-through card in the system sans-serif font.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-18, docs, "Present the whole walk-through in the README", depends on T-6, T-7, T-8, and T-9, ended in todo:
Story: As a person with a desktop browser, I want to open a single page by double click, with no server, and walk with the mouse and keyboard through a 3D building of three floors joined by stairs, going up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: `README.md` as one page that presents the whole story, which the development tickets each wrote a piece of: what the page is, how to open it (double click `index.html`, no server, no network, keep the files beside it), the browsers it needs and what to do when it says WebGL is off, how to start and pause, the controls, the building's plan (three floors, hall, Rooms A–C, stairs, floor colours), how to run the tests, and the three.js licence in `vendor/`.
Not touched: The code (`index.html`, `src/`, `vendor/`, `test/`), AGENTS.md and DEVELOPMENT.md.
Accepted when: A person reading only `README.md` can open the page by double click with no server, start and pause it, walk through the building with the mouse and keys, go up and down the stairs and in and out of the rooms, and knows what to do when the page says it cannot show 3D or a file is missing; every word of it is true to the page.
Note on T-1 (note): Design note is on T-1. Tickets under it: development T-2…T-9 (building data, walls, stairs, place label, page and failures, start/pause card, walking, signs and lamps); qa T-10…T-16; design T-17; docs T-18 (README as a whole). Security Adviser not asked: no outside input, secret or permission.
Moved T-1 from refinement to in-progress

# Files
No file added, changed or deleted.
