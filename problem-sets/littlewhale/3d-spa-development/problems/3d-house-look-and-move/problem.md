# Look with the mouse and move with the keys

Story: As a person curious about a small house, I want to open a single page with a double click and walk through a small 3D house of a few rooms, looking around with the mouse and moving with the keyboard, in and out of its rooms through its door, so that I can look around the house as if I were inside it, without installing or running anything.
Builds: Looking around and walking, as pure logic. `src/movement.js` (new; a classic browser script that sets a global and uses `module.exports` under Node) and `test/movement.test.js` (new).
Not touched: Every other file; `README.md`; `AGENTS.md`, `DEVELOPMENT.md`. No walls or collision yet.
Accepted when: `node --test` passes, and a test of movement shows:
- mouse moves turn yaw and pitch, and pitch stops short of straight up or down however far the mouse goes;
- W/↑, S/↓, A/←, D/→ move forward, back, left and right relative to the direction the person faces, at walking speed;
- looking up or down while walking keeps the person on the ground;
- two keys at once are no faster than one.
