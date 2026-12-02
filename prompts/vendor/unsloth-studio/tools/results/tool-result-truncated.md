---
name: Tool result truncated notice
source: studio/backend/core/inference/tools.py:23115
kind: tool
used: Appended when a tool result exceeds the hard character cap; the spill variant is used when python or terminal can read the saved file.
---

## Output saved to a file

{{head}}

... (tool result truncated to {{cap}} chars for the model; {{spill_phrase}} in the working directory. Search it instead of re-running the call, e.g. {{ways}}.)

## Not retained

{{head}}

... (tool result truncated to {{cap}} chars for the model; the full output is not retained in model context.)

## Notes

{{spill_phrase}} is "full output saved to {{path}}" or "the first 8388608 bytes of it are saved to {{path}}". {{ways}} joins with ", or " the examples `grep -n 'pattern' {{path}}`, `sed -n '1,200p' {{path}}` (POSIX shell), `findstr /n "pattern" {{path}}` (Windows cmd), and `open({{path}}) in python`, depending on which tools are enabled.
