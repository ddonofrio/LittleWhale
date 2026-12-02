---
name: Background processes stopped note
source: studio/backend/core/inference/tools.py:24030
kind: tool
used: Prepended to terminal output when background processes still writing to it were stopped as the command exited.
---

[Background processes still writing to this output were stopped when the command exited. To keep one running, redirect its output to a file, e.g. `nohup cmd > out.log 2>&1 &`.]
