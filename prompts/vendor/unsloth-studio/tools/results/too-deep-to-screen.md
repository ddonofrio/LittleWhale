---
name: Too deep to screen
source: studio/backend/core/inference/tools.py:3455
kind: tool
used: Returned when python code, a terminal command or MCP arguments are nested too deeply for the safety check.
---

## python

Error: the code is nested too deeply for the safety check to analyse, so it was not run. Simplify it (for example, split long expressions into several statements) and run it again.

## terminal

Error: the command is nested too deeply for the safety check to analyse, so it was not run. Simplify it and run it again.

## MCP tool

Error: the tool arguments are nested too deeply for the safety check to analyse, so the call was not made. Simplify them and try again.
