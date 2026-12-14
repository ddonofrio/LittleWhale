# The Agent training view and the training window

Agent training was given its place in the desktop: a location "Agent training" in My Little Whale's Build group, after Kanban, with a dumbbell icon, and a desktop icon beside My Little Whale, the Workflow Wizard and Self-Improvement that opens it.

- The view ([`trainings.js`](../../web/public/trainings.js)) was made a collection like the others: New Training, the person's trainings, then the predefined ones in the LittleWhale folder. Each tile shows the training's line and a status dot. It is read again on `trainings-changed` and every 10 s.
- The training window ([`training-window.js`](../../web/public/training-window.js), styled by [`training.css`](../../web/public/training.css)) was modelled on Unsloth's training screen, adapted to an agent's training:
  - The cards: what is trained (workflow, the agent that leads one of its harness nodes, the model to train); the reference, judge and adjuster folded in one line; the problem set with each problem's side; the parameters, Simple and Advanced; the configuration.
  - The preview beside them gives the run's rows and its call counts, and ends in one button. The button names the first thing missing until nothing is, then says Train.
  - Once Train is pressed, the cards turned read-only and the preview became the live panel: what runs now, the nearness and failure charts, the rounds newest first with each change, and Stop or Continue. A finished training shows its frozen sheet there, with Train again, Duplicate and Delete.
  - A predefined set-up opens read-only but for its four models, and Train makes it the person's own.
- Every rule the screen shows was put in pure functions in [`training-display.js`](../../web/public/training-display.js), tested in [`training-display.test.mjs`](../../web/tests/training-display.test.mjs). This includes `lineOf`, the one line with every model, the rounds and the nearness, which the server's routes and the workflow's Options window use.
- Two choices the design left open:
  - A finished training that applied but was replaced by a newer one of the same workflow, agent and model ends its line with "replaced by a newer training".
  - The cost of a role on the sheet is read as dollars, or as unpriced when it has no number.
