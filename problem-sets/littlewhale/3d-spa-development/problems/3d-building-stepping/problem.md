# Step a position by the keys held and the look direction

Story: As a person curious about a building, I want to open a single page by double click and walk through a 3D building of three floors joined by stairs, looking around with the mouse and moving with the keyboard, up and down the stairs and in and out of its rooms, so that I can explore the building as if I were inside it.
Builds: `src/movement.js` (new, a classic script that also exports through `module.exports` when it exists) and `test/movement.test.js` (new). W/↑ moves forward, S/↓ back, A/← steps left and D/→ steps right, at a steady pace that follows the look direction. Releasing the keys stops the person. There is no run and no jump.
Not touched: Walls, stairs, the page, the building.
Accepted when: A test of stepping shows equal distance per second for each key, and diagonal moves no faster than straight ones. It also shows no movement with no key held, and that forward follows the turn of the look direction. `node --test` passes.
Evidence: New file; this is the pure movement the design note on T-1 separates from `src/main.js`. No .js file exists in the project yet (glob).
