# Answer
I've moved T-1 forward with its design note and 17 tickets under it: 8 to build the house page (T-2 to T-9), 8 checks of what a person does on it (T-10 to T-17), and 1 check of what a person sees (T-18).

# On the board
Note on T-1 (note): Design note (T-1)

Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.

Design:
- One page, index.html at the project root, opened by double click as file://, with no server, no build and no third-party library: classic <script> tags only (ES modules are blocked on file://), drawing into a full-window <canvas> with raw WebGL.
- house.js holds the house as data: axis-aligned boxes (walls cut around the door and window openings, floor, ceiling, ground) plus the sloped roof, each with its colour; and the rooms as named floor rectangles (Hall, Living room, Kitchen; Outside elsewhere).
- walk.js holds the pure logic: turning by mouse with pitch clamped short of straight up/down; moving by W A S D / arrows at 2.5 m/s relative to where the person looks, eyes at 1.6 m; solid walls with a 0.3 m stop and sliding along them; doorways open; windows in solid wall; an invisible edge 20 m from the house; the room name at a point.
- render.js draws the house's shapes with one WebGL shader (flat colour, simple shading per face). main.js wires the page: overlay, Pointer Lock, keys, the "+" and the two labels, pause on Esc or blur (held keys let go), and the no-WebGL message.
- house.js and walk.js are classic scripts that also set module.exports when loaded in Node, so they are tested with Node's built-in runner (node --test), with no dependency. The page itself is checked by opening it in a browser; the project has no end-to-end runner (row: none).
- README.md is created (how to open the page, the three key lines); AGENTS.md's Tests table is filled in by the first ticket that adds tests.

Parts (the project holds only AGENTS.md and DEVELOPMENT.md today; all others are new):
- index.html (page, overlay, labels, inline or linked style.css)
- house.js, walk.js, render.js, main.js (root)
- test/house.test.js, test/walk.test.js
- README.md (new)
- AGENTS.md (Tests table rows only)

Not in this story: furniture, textures, stairs or an upper floor, jumping or running, a door that opens and closes (it stands open), glass in the windows, sound, touch/mobile or gamepad controls, a server or build step, any third-party 3D library.

Opened: double-click index.html at the project root; it opens as file:// with no server. The first thing seen is the house, drawn but still, behind a black veil at 60% with the overlay on top. A click on the button locks the mouse (the browser needs a click for Pointer Lock, and a new click after the mouse is freed).

Shows, in order:
1. The overlay, centred: heading, button (focused, so Enter works too), three key lines.
2. Start: outside on green grass under a light-blue sky, about 6 m from the front door, facing it.
3. The house, 9 × 6 m, white outside walls, red sloped roof, three rooms side by side: Hall in the middle with the front door (opening 1 m × 2.1 m, brown door standing open against the inside wall); Living room on the left and Kitchen on the right, each entered from the Hall through a doorless opening 0.9 m × 2.1 m.
4. Windows: one each side of the front door, one in each side wall, one in the Hall's back wall; each 1.2 × 1 m, 0.9 m above the floor, an open hole with a white frame, showing sky and grass.
5. Inside: wood-brown floor, flat white ceiling at 2.6 m; walls pale yellow in the Hall, pale green in the Living room, pale blue in the Kitchen.
6. While walking: a small white "+" with a dark outline at the centre; top-left the place: Outside, Hall, Living room or Kitchen; bottom-left the key line, white on a dark strip.

Words:
- Page title and overlay heading: "Walk through a small house"
- Button: "Start walking"
- Key lines: "Walk: W A S D or arrow keys" / "Look: mouse" / "Free the mouse: Esc"
- Bottom line while walking: "W A S D or arrows: walk · Mouse: look · Esc: free the mouse"
- Paused: heading "Paused", button "Keep walking", same three key lines
- Mouse not locked (under the button): "The mouse could not be locked. Click the button again."
- No WebGL: "Your browser cannot show this house: it needs WebGL." then "Try a recent Firefox, Chrome, Edge or Safari, or turn on hardware acceleration in its settings."

States:
- Before the click: the still house behind the overlay, never a blank page.
- Waiting: none; the page loads no files, the house shows at once.
- Walking: overlay gone, cursor hidden, "+" and both labels shown.
- Paused (Esc, or the window loses focus): overlay back as "Paused", walking stops, held keys let go so the person does not drift.
- Failed, no WebGL: the two lines replace the house, dark on white, centred, no overlay.
- Failed, mouse not locked: the message under the button.
- Small screen: overlay text wraps and stays centred; the 3D view always fills the window.

Keys and feel: W/↑ forward, S/↓ back, A/← step left, D/→ step right; no jump, no run; 2.5 m/s; eyes 1.6 m; walls solid with a 0.3 m stop and sliding; doorways passable; windows not passable; invisible edge 20 m from the house.

Security Adviser not asked: the story takes no data from outside (only the person's own keys and mouse), handles no secret and changes no permission.
Created T-2, development, "Describe the house and its rooms as data", ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: The house the person walks through, kept as data for other code to read. New house.js at the project root is a classic script that also sets module.exports when loaded in Node. It holds axis-aligned boxes, each with its colour: the walls cut around the door and window openings, the floor, the ceiling, the ground, the open door and the window frames. It also holds the sloped roof, and the rooms as named floor rectangles. Adds test/house.test.js (Node's built-in runner, no dependency). Fills the AGENTS.md Tests rows if they are still empty: one test file `node --test <file>`, every test `node --test`, end-to-end `none`. README: no change, since a person sees nothing new yet.
Not touched: DEVELOPMENT.md; AGENTS.md outside its Tests table. No page, no walking logic, no drawing.
Accepted when: `node --test test/house.test.js` passes, and its tests show all of these:
- The house is 9 × 6 m, with three rooms side by side. Seen from the front, "Hall" is in the middle, "Living room" on the left and "Kitchen" on the right.
- The front door opening in the Hall's front wall is 1 m × 2.1 m, with a brown door standing open against the inside wall.
- A doorless opening 0.9 m × 2.1 m leads from the Hall into each side room.
- There are five windows, each 1.2 × 1 m and 0.9 m above the floor: one each side of the front door, one in each side wall, and one in the Hall's back wall. Each is an open hole with a white frame.
- The ceiling is flat at 2.6 m.
- Colours: white outside walls, red sloped roof, wood-brown floor, green ground; inside walls pale yellow in the Hall, pale green in the Living room, pale blue in the Kitchen.
- AGENTS.md's Tests table names `node --test <file>`, `node --test`, and `none` for end-to-end.
Created T-3, development, "Turn and move the walker", ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Looking around and walking, with no walls yet. New walk.js at the project root is a classic script that also sets module.exports when loaded in Node. Mouse movement turns the view, with pitch stopped short of straight up or down. W A S D and the arrow keys move the person at 2.5 m/s relative to where they look, eyes at 1.6 m. Adds test/walk.test.js (Node's built-in runner, no dependency). Fills the AGENTS.md Tests rows if they are still empty: one test file `node --test <file>`, every test `node --test`, end-to-end `none`. README: no change.
Not touched: house.js. Walls, the 20 m edge and room names (later tickets). No page. DEVELOPMENT.md; AGENTS.md outside its Tests table.
Accepted when: `node --test test/walk.test.js` passes, and its tests show all of these:
- Moving the mouse turns the view left, right, up and down; pitch stops short of straight up and straight down however far the mouse goes.
- W/↑ moves forward, S/↓ back, A/← steps left, D/→ steps right, along the floor and relative to where the person faces; looking up or down does not lift or sink them.
- Holding a key for 1 s moves the person 2.5 m, and two keys held together are no faster.
- Eyes stay at 1.6 m, and no key jumps or runs.
- AGENTS.md's Tests table names `node --test <file>`, `node --test`, and `none` for end-to-end.
Created T-4, development, "Stop the walker at walls and at the edge", depends on T-2 and T-3, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Solid walls in walk.js, read from house.js: the person stops 0.3 m from a wall and slides along it. Doorways are open, windows are solid wall, and an invisible edge stands 20 m from the house. Adds tests to test/walk.test.js. README: no change.
Not touched: house.js (walk.js only reads it). Turning and the 2.5 m/s speed stay as they are. No page. DEVELOPMENT.md; AGENTS.md outside its Tests table.
Accepted when: `node --test test/walk.test.js` passes, and its tests show all of these:
- Walking straight at any wall stops 0.3 m short of it, and walking at a slant slides along it.
- The person walks in and out through the front door and through both 0.9 m openings between the Hall and the side rooms.
- No window lets them through, from inside or outside.
- They stop 20 m from the house on every side.
Created T-5, development, "Name the place at a point", depends on T-2 and T-3, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: The room name at a point, in walk.js, taken from the room rectangles in house.js. Adds tests to test/walk.test.js. README: no change.
Not touched: house.js; moving and turning; walls and the edge. No page. DEVELOPMENT.md; AGENTS.md outside its Tests table.
Accepted when: `node --test test/walk.test.js` passes, and its tests show that a point inside each room gives "Hall", "Living room" or "Kitchen", and a point on the grass gives "Outside".
Created T-6, development, "Draw the still house on the page, or say that WebGL is missing", depends on T-2 and T-3, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: The page a person opens. New index.html at the project root: page title, full-window <canvas>, classic <script> tags only (no ES modules, no third-party library), style inline or in style.css. New render.js: one WebGL shader, flat colour, simple shading per face, drawing house.js's shapes. New main.js: draws the house from the start view, redraws when the window is resized, and shows the no-WebGL message. New README.md: what the page is, and how to open it (double-click index.html; no server, no build, no install). Test file: none; the page is checked in a browser, and the end-to-end row is `none`.
Not touched: house.js, walk.js and their tests. No overlay, no input. DEVELOPMENT.md; AGENTS.md.
Accepted when: Double-clicking index.html at the project root opens it as file:// with no server, and the tab reads "Walk through a small house".
- The house shows at once, with no file loaded and never a blank page, and the view fills the whole window.
- The view is from the start: outside on green grass under a light-blue sky, about 6 m from the front door and facing it, eyes at 1.6 m.
- The walls are white and the roof is red and sloped. The brown door stands open inside, and the windows either side of it are open holes with white frames.
- Resizing the window keeps the view filling it.
- With WebGL turned off, the house is replaced by two lines, dark on white and centred: "Your browser cannot show this house: it needs WebGL." then "Try a recent Firefox, Chrome, Edge or Safari, or turn on hardware acceleration in its settings."
- README.md says to double-click index.html, with no server, build or install.
Created T-7, development, "Show the start overlay over the still house", depends on T-6, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: The first screen: a black veil at 60% over the still house, and a centred overlay with a heading, a focused button and three key lines, in index.html, style.css (or inline style) and main.js. Test file: none. README: no change, since no key works yet.
Not touched: render.js, house.js, walk.js and their tests. The button does not lock the mouse yet. DEVELOPMENT.md; AGENTS.md.
Accepted when: Double-clicking index.html at the project root (file://, no server) shows the still house behind a black veil at 60%, with centred on top:
- the heading "Walk through a small house";
- the button "Start walking", already focused so Enter reaches it;
- the lines "Walk: W A S D or arrow keys" / "Look: mouse" / "Free the mouse: Esc".
In a narrow window the text wraps and stays centred, and the 3D view still fills the window. With WebGL off, only the two no-WebGL lines show, with no overlay.
Created T-8, development, "Walk through the house with the mouse and keys", depends on T-3, T-4, T-5, T-6, and T-7, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Walking. main.js connects the button to Pointer Lock and sends mouse movement and held keys each frame to walk.js (which applies walls and the edge). It redraws with render.js and shows the "+", the place label top-left and the key line bottom-left. It shows the message under the button when the lock fails. README.md gets the three key lines. Test file: none; the logic is already tested in test/walk.test.js.
Not touched: house.js; the shader in render.js; the rules in walk.js (only called). Pausing (next ticket). DEVELOPMENT.md; AGENTS.md.
Accepted when: Double-clicking index.html at the project root (file://, no server), then clicking "Start walking" or pressing Enter, locks the mouse.
- The overlay goes and the cursor is hidden. A small white "+" with a dark outline sits at the centre. Top-left reads "Outside". Bottom-left reads "W A S D or arrows: walk · Mouse: look · Esc: free the mouse", white on a dark strip.
- The mouse looks around, and W A S D or the arrows walk at 2.5 m/s.
- Inside, the floor is wood-brown and the ceiling flat and white. The top-left label follows the person: "Hall" (pale yellow walls), "Living room" (pale green), "Kitchen" (pale blue), "Outside".
- Walls stop the person and they slide along them. Windows show sky and grass but cannot be walked through. The grass ends invisibly 20 m out.
- When the browser refuses the lock, "The mouse could not be locked. Click the button again." shows under the button, and a new click tries again.
- README.md has the lines "Walk: W A S D or arrow keys" / "Look: mouse" / "Free the mouse: Esc".
Created T-9, development, "Pause on Esc or when the window loses focus", depends on T-8, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Pausing, in main.js and the overlay. Losing Pointer Lock (Esc) or losing window focus brings the overlay back as "Paused", stops walking and lets go of held keys. "Keep walking" locks the mouse again. Test file: none. README: no change, since its Esc line comes from the walking ticket.
Not touched: house.js, walk.js, render.js; the words of the start overlay. DEVELOPMENT.md; AGENTS.md.
Accepted when: Double-clicking index.html at the project root (file://, no server), walking, then pressing Esc or switching to another window brings back the veil and the overlay.
- The overlay has the heading "Paused", the button "Keep walking" and the same three key lines.
- The cursor shows, and the person stands still even if W was held while pausing.
- Clicking "Keep walking" locks the mouse again; walking goes on from the same place and view, with no drift.
- A refused lock shows "The mouse could not be locked. Click the button again." under the button.
Created T-10, qa, "Check: the still house shows when the page is opened", depends on T-2, T-3, and T-6, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Checks opening by double click with no server, and the house drawn in 3D.
Not touched: Overlay, walking, walls, place names, pause, missing WebGL.
Accepted when: A person double-clicks index.html and it opens as file://, with nothing to start or install. The house fills the window, seen from the grass in front of it under the sky, facing the open front door, with the roof and windows visible. The view still fills a small window.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-11, qa, "Check: the page says that WebGL is missing", depends on T-6, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Checks the "no WebGL" state.
Not touched: The drawn house, overlay, walking, pause.
Accepted when: A person opens the page in a browser with WebGL off. Instead of a blank page or an overlay, they see two lines: one says the house needs WebGL, the other says what to try.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-12, qa, "Check: the start overlay shows over the still house", depends on T-6 and T-7, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Checks the screen before the first click.
Not touched: Locking the mouse, walking, pause.
Accepted when: When the page opens, a person sees the still house behind a dark veil with a heading, a button that already has focus, and the three key lines. On a narrow window the text wraps and stays readable.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-13, qa, "Check: walk and look around with the mouse and keys", depends on T-3, T-6, T-7, and T-8, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Checks mouse lock, turning, moving, and what shows while walking.
Not touched: Walls and edge, place names, refused lock, pause.
Accepted when: A person clicks "Start walking". The overlay goes, the cursor hides, and a "+" shows in the centre with the key line at bottom-left. Moving the mouse turns the view, and looking up or down stops before the view flips. W A S D or the arrow keys move forward, back and sideways relative to the way the person looks, at a steady walking pace and a constant eye height.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-14, qa, "Check: go in and out of the rooms, stopped by walls and windows", depends on T-2, T-4, and T-8, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Checks the door and openings that let a person through, walls, windows, and the edge.
Not touched: Place names, overlay, pause.
Accepted when: A person walks through the front door into the Hall, through the openings into the Living room and the Kitchen, and back outside. Walking into a wall stops them just short of it, and walking at an angle slides them along it. Windows can be seen through but not walked through. Walking away from the house stops at an invisible edge.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-15, qa, "Check: the place where the walker stands is named", depends on T-2, T-5, and T-8, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Checks the place label while walking.
Not touched: Moving, walls, pause.
Accepted when: The label at top-left reads Outside at the start. It changes to Hall, Living room or Kitchen as the person enters each room, and changes back when they leave.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-16, qa, "Check: the page says when the mouse could not be locked", depends on T-7 and T-8, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Checks the "lock refused" state.
Not touched: Walking, pause, missing WebGL.
Accepted when: If the browser refuses the mouse lock, the overlay stays and a message under the button says the lock failed. Clicking the button again tries again.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-17, qa, "Check: pause on Esc or when the window loses focus", depends on T-8 and T-9, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Checks the paused state and going back to walking.
Not touched: Start overlay, walls, place names.
Accepted when: A person presses Esc or switches to another window while walking. The mouse is freed and the overlay shows "Paused" with "Keep walking". If they were holding a key, the walker does not keep moving. Clicking "Keep walking" locks the mouse again, and they carry on from the same place, facing the same way.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Created T-18, design, "Check what a person sees of the house page", depends on T-2, T-6, T-7, T-8, and T-9, ended in todo:
Story: As a person with a browser, I want to open a single page by double click and walk through a small 3D house of a few rooms, with a door and windows, looking around with the mouse and moving with the keyboard, so that I can go in and out of its rooms and look around them with no server to start.
Builds: Checks what a person sees and reads on index.html: the design note's Shows, Words and States (design note on T-1).
Not touched: The rest of the story: the house data, walking logic, walls and edge, place lookup, and the tests, which their own tickets and checks cover.
Accepted when: Opened: double-click index.html at the project root (file://, no server). A person sees, as the design note says:
Shows, in order: the overlay centred (heading, focused button, three key lines) over the still house behind a black veil at 60%; start outside on green grass under a light-blue sky, about 6 m from the front door, facing it; the house 9 × 6 m, white outside walls, red sloped roof; Hall in the middle with the brown front door standing open against the inside wall; Living room on the left and Kitchen on the right through doorless openings; five open windows with white frames (each side of the front door, each side wall, the Hall's back wall) showing sky and grass; wood-brown floor, flat white ceiling; walls pale yellow in the Hall, pale green in the Living room, pale blue in the Kitchen; while walking a small white "+" with a dark outline at the centre, the place top-left (Outside, Hall, Living room, Kitchen), and the key line bottom-left, white on a dark strip.
Words, exactly: title and heading "Walk through a small house"; button "Start walking"; key lines "Walk: W A S D or arrow keys" / "Look: mouse" / "Free the mouse: Esc"; walking line "W A S D or arrows: walk · Mouse: look · Esc: free the mouse"; paused heading "Paused" and button "Keep walking" with the same three key lines; under the button when the lock is refused "The mouse could not be locked. Click the button again."; without WebGL "Your browser cannot show this house: it needs WebGL." then "Try a recent Firefox, Chrome, Edge or Safari, or turn on hardware acceleration in its settings."
States: before the click the still house behind the overlay, never a blank page; no waiting state; walking with the overlay gone and the cursor hidden; paused on Esc or window blur with the overlay back as "Paused" and no drift; no WebGL with the two lines dark on white, centred, no overlay; lock refused with the message under the button; on a small screen the overlay text wraps and stays centred and the 3D view fills the window.
What is validated is that the functionality works as a person uses it, not only that its parts are there.
Note on T-1 (note): Tickets under T-1. Development, in order: T-2 house data; T-3 turn and move; T-4 walls and edge (T-2, T-3); T-5 place name (T-2, T-3); T-6 still house page + no-WebGL + README (T-2, T-3); T-7 start overlay (T-6); T-8 walking with Pointer Lock + README key lines (T-3..T-7); T-9 pause (T-8). QA: T-10 still house, T-11 no WebGL, T-12 start overlay, T-13 walk and look, T-14 rooms/walls/windows/edge, T-15 place label, T-16 lock refused, T-17 pause. Design: T-18 (Shows, Words, States). No security ticket: Security Adviser not asked (no outside data, no secret, no permission). No docs ticket: README.md is built by T-6 (how to open) and T-8 (key lines), so no page is left without an owner.
Note on T-1 (note): Design note written. Created development tickets T-2 to T-9, QA checks T-10 to T-17 and design check T-18. No security ticket, because the story takes no outside data. No docs ticket, because T-6 and T-8 build the README.
Moved T-1 from refinement to in-progress

# Files
No file added, changed or deleted.
