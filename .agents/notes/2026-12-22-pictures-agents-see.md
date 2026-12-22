# Show the pictures the agents see

A screenshot an agent took, or a picture file it read, went only to its model and to the runtime's store, so a person who watched a run could not see what the agent was looking at. The maintainer asked to see them as thumbnails that a click opens, and placed them in the run's journal.

- The journal of a selected agent shows each picture under the step that showed it ([`trace.js`](../../web/public/trace.js) `harnessChat` finds them in the trace). The journal of the whole run, which has no steps, shows a strip for each agent between two messages, the newest picture first ([`pictures.js`](../../web/public/pictures.js), [`run-pictures.js`](../../web/public/run-pictures.js)). A strip is by the agent's name, not its session: a team that launches a fresh checker for every look would otherwise push the conversation away. A run shown as a chat has the strips from the same drawing.
- A run copies each picture to `pictures/` in its logs ([`picture-log.mjs`](../../web/picture-log.mjs)), with one line for each time an agent was shown one. The index is apart from the trace, so the pictures of a harness's earlier conversations stay, and apart from the run's messages, whose 1000 places they would take. The page is sent only the lines it lacks and loads a picture when its thumbnail comes into view; a strip shows 24 and brings earlier ones on a click.
- The engine gained `engine.image(id)` ([`images.mjs`](../../engine/host/images.mjs)), which reads a picture from DeepSeek Harness's attachment store. Nothing on the way to the model changed.
- Any tool whose result holds an image is covered, the computer and office tools too. A model without image input is refused before a picture is taken, so there is none to show. There is no option: seeing what an agent saw is not a choice.
- The scripted model may say what a model takes (`input`), so an end-to-end test can give one eyes.

The trace in the properties panel still shows a picture's result as its text only. [`seen-pictures.e2e.mjs`](../../web/tests/e2e/seen-pictures.e2e.mjs) covers it in a real browser.
