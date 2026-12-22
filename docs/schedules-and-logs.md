# Schedules and logs

## Schedules

An agent can schedule tasks for its own conversation (a reminder, a periodic check, a follow-up) when its harness turns on **Agent schedules** (feature **Scheduled tasks**, in the Integrations group of the [harness options](harnesses.md#integrations); off in the LittleWhale preset, on in DeepSeek Harness and Kilo Code). The same feature sets how many tasks a session may hold, how far ahead, and what a run with nobody present may do. The engine stores each task and delivers it when due, even after the run window closes or the server restarts.

Open **My Little Whale** → **Schedules** (in Activity), or click a task in the Workspace overview. Each task shows:

| Field | Meaning |
|---|---|
| **Title** and **prompt** | What the agent will be told when it comes due |
| **Next due** | When it fires next |
| **Recurrence** | Whether and how it repeats |
| **Status** and **history** | Its state, and its recent deliveries |
| **Run** and **harness** | Links to the run canvas it belongs to |

**Cancel** removes a task, after asking.

### When a task comes due

- If its run is **in progress**, the harness takes it as a turn of its own (opening the harness if needed). The journal shows the message under the schedule's name, and the answer follows the workflow's arrows.
- If its run is **paused**, it waits; resuming delivers everything that came due meanwhile.
- If its run has **ended** or was forgotten, the task waits, and Schedules says it is waiting for a run that has ended.
- If the server was down when a task came due, it is delivered when the server starts again.

## Logs

The **Logs** location points you to **Runs**: a run's journal and trace are read on its [run canvas](runs.md#the-run-canvas).

On disk, each run writes to its log group's folder, `~/.littlewhale/logs/<log group>/<run id>/`:

| File | Contents |
|---|---|
| `run.json` | The run as it is now, its chat included |
| `events.jsonl` | One line per thing that happened: launched, a message, an answer, paused, settings changed… |
| `<node>.trace.jsonl` | For each harness node, its agents' session events in its current conversation: what the trace, the journal, and the statistics are drawn from |
| `conversations/<node>/<n>.trace.jsonl` | The traces of a harness node's earlier conversations, numbered from 1, set aside each time an arrow [started a new conversation](workflows.md#arrows-that-start-a-new-conversation). The run's views no longer read them |
| `attachments/` | Files attached to messages |
| `shows/` | HTML pages agents showed |
| `pictures/` | The [pictures agents saw](runs.md#what-agents-see), such as screenshots of their browser, each once, and `index.jsonl`, one line for each time an agent saw one |

Renaming a log group renames its folder (while the folder is still where its name put it), and moving a run to another log group takes its logs along. A restart of the run clears its traces, those of earlier conversations included, and its pictures. Deleting a run removes the traces of its earlier conversations (`conversations/`); its other logs stay.
