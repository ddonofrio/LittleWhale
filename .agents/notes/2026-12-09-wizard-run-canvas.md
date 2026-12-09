# Show the Workflow Wizard's run like any run

The wizard's run kept a window of its own: its desktop icon had the wizard's picture and opened a chat that left out the agent's trace, so the user could not see what it thought.

- The wizard's window keeps only the Model and Workflow steps. Starting closes it and opens the run's canvas, with its chat, workflow, and trace ([`web/public/wizard.js`](../../web/public/wizard.js)).
- The run's desktop icon is a run's, with the run picture, and opens its run window; when the run needs the user or finishes, its canvas opens, and a finished wizard's run opens the workflow it built too ([`web/public/desktop.js`](../../web/public/desktop.js)).
- While a wizard's run is in progress, the Workflow Wizard icon opens that run's canvas.
