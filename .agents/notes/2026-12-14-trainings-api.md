# The routes of Agent training

Agent training was given its HTTP routes, [`web/trainings-api.mjs`](../../web/trainings-api.mjs), which [`web/server.mjs`](../../web/server.mjs) mounts beside the boards' (design 5.5).

- `/api/trainings` was made to list every training as an entry: its `training.json`, with the workflow, node, agent and models taken out of its set-up, the agent's and the workflow's names, `outdated` (its place changed since Train), `inUse` (it is the training the store's index applies now) and its one-line summary (`lineOf`, `web/public/training-display.js`). A set-up is made, copied from any training, saved and deleted there; the store's refusals answer with their status and sentence.
- Train (`POST /api/trainings/<id>/start`) was made to answer what is missing, every sentence in the order of the training window's button, the offline providers last, before the trainer is asked; the models given are saved into a person's set-up, and a predefined set-up is handed to the trainer with them, which makes it the person's own. Stop, Continue and the status that answers unchanged until something changes are the trainer's (`web/trainer.mjs`), passed through.
- A finished round, a version with its diff from version 0, a run's trace, and the problem sets are read from their directories.
- `GET /api/workflows` was made to give each workflow its trainings and `trainedFor`, the keys of the models its trainings in use were made for. They are added in that route and in the order's answer only, not in every reading of the workflows, which the runs and the boards do often. A workflow is deleted with the person's trainings of it, refused while one of them runs.
- The server was made to start the trainer with its engine and saved items, resume the trainings found running, close it before the engine, and close it and make a new one on a reset. Its runtime context was given the trainings that apply (`trainingsThatApply`), so a person's runs now open on the trained versions.

The routes as built, field by field, were recorded for the view and the marks in the design folder. The guide is the documentation module's.
