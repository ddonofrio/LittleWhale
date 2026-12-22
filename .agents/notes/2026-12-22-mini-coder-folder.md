# Mini Coder's chats work in a folder the user chooses

Every chat worked in a new folder, so Mini Coder could not be pointed at a project, as any code tool can. Its footer now has a button for the working folder: one click opens the folder picker, and the folder chosen holds for every next chat until another, or a new folder each chat, is chosen.

- The folder is a second option of the workflow, `folder`, kept in `workflow-options.json` beside the model ([`web/server.mjs`](../../web/server.mjs), `keepWorkflowOptions`). `PUT /api/workflows/<id>/options` takes either or both, leaves the one not named as it is, and refuses a folder that does not exist.
- The chat launches its run with an environment, as the run window does: the one already saved for that folder, else a new one named as the folder ([`mini-coder-setup.js`](../../web/public/mini-coder-setup.js), `launchPlace`). Nothing changed in how a run is launched or what its agents may write.
- A launch makes a folder that is missing. The chat looks first, and when the chosen folder is gone it says so and asks, rather than start in an empty folder.

The Options window of Advanced View does not show the folder: only Mini Coder's chat uses it, and there every workflow would have the field.
