# Continue a subagent with the prompt alone, and read an empty task_id as left out

Two kinds of failed `subagent` call in Agent training's runs were the tool's own doing:

- Continuing a subagent (`task_id` and a prompt) was refused by the schema for want of `description`, a display name only a launch uses. `description` and `agent` are now optional in [the library file](../../tools/littlewhale/agents/subagent.json); the tool ([plugin.mjs](../../engine/tools/agents/plugin.mjs)) refuses a launch without them with `INVALID_ARGS` (still counted by malformed-call-breaker) and a text saying what a launch needs and what a continuation needs (`launchNeedsText`, [rules.mjs](../../engine/features/subagents/rules.mjs)). The parameter texts say "Needed to launch" for `description` and `agent`, and `task_id`'s says continuing needs only `task_id` and `prompt`; the sentence on continuing moved from the tool's description into `task_id`'s, so a harness that offers no `task_id` no longer mentions it there.
- A launch sent with `"task_id": ""` was refused as naming no subagent. `subagent` and `subagent_fork` now drop `task_id`, `name`, and `model` when empty or blank (`withoutBlanks`); any other value, such as `none`, is a name and keeps its refusal.

The empty-string rule is the launch tools' own, not tool-call-repair's: across the tool library an empty optional string means something for several tools (an empty notebook cell's `source`, `team_task_update`'s `subject` and `description`, `computer`'s `text`, `schedule_edit`'s `prompt`), so a rule for every tool would change what those calls do.

Four behaviors of the subagents feature cover it: `continue-with-prompt-only`, `launch-needs-description-and-agent`, `empty-optional-is-absent`, and `unknown-task-refused`.
