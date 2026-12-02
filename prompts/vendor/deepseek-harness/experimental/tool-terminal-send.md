---
name: terminal_send
source: packages/experimental/tool-terminal/src/index.ts:208
kind: tool
used: Offered to the model when the tool-terminal plugin is loaded, to write input to a persistent terminal.
---

Send text to a persistent terminal. By default Enter is submitted and the call waits for a prompt, stdin wait, output silence, timeout, or session exit.

## When background mode is enabled (enableRunInBackground, default true)

Appended to the description:

 Background mode returns a job id for job_output/job_kill.

## Parameters

- sessionId: Terminal session id returned by terminal_open or terminal_list.
- text: UTF-8 text to write to the terminal.
- submit: Submit Enter after text (default true). Set false for control characters or incomplete REPL input.
- run_in_background (when enableRunInBackground is true): Return a job id immediately; collect with job_output or stop with job_kill.
