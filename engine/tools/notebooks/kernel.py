# The notebooks family's kernel host: a Python process that holds one Jupyter kernel for one notebook and runs the
# cells it is sent, one at a time. The kernel is ipykernel's in-process kernel, which every Jupyter installation
# has: it runs cells in this process, with IPython's display, results, and tracebacks, and keeps their variables
# between cells, without the sockets a separate kernel would open. kernel.mjs starts it with `python -c`, so the file
# itself is never read by the sandboxed process.
#
# Protocol, one JSON value per line: it writes {"ready": true, "language": ...} once the kernel runs, or
# {"ready": false, "error": ...}; for each request {"id": n, "code": "..."} on stdin it writes
# {"id": n, "status": "ok" | "error", "execution_count": n, "messages": [{"msg_type", "content"}]}. Protocol lines
# go to a copy of the original stdout; the process's own stdout is pointed at stderr, so a program the cell starts
# cannot write into the protocol.
import json
import os
import sys

_protocol = os.fdopen(os.dup(1), "w", encoding="utf-8")
os.dup2(2, 1)


def _send(value):
    _protocol.write(json.dumps(value, default=str) + "\n")
    _protocol.flush()


try:
    from ipykernel.inprocess.manager import InProcessKernelManager

    _manager = InProcessKernelManager()
    _manager.start_kernel()
    _client = _manager.client()
    _client.start_channels()
    _language = _manager.kernel.language_info.get("name", "python")
except Exception as error:  # noqa: BLE001 - reported to the engine, which tells the model
    _send({"ready": False, "error": f"{type(error).__name__}: {error}"})
    sys.exit(0)

_send({"ready": True, "language": _language})

_KEPT = {"stream", "display_data", "execute_result", "error", "clear_output"}

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    request = json.loads(line)
    try:
        msg_id = _client.execute(request["code"])
        reply = _client.get_shell_msg(timeout=5)
        messages = [
            {"msg_type": msg["msg_type"], "content": msg["content"]}
            for msg in _client.iopub_channel.get_msgs()
            if msg["msg_type"] in _KEPT and msg.get("parent_header", {}).get("msg_id") == msg_id
        ]
        content = reply["content"]
        _send({"id": request["id"], "status": content.get("status", "error"), "execution_count": content.get("execution_count"), "messages": messages})
    except Exception as error:  # noqa: BLE001 - reported to the engine, which tells the model
        _send({"id": request["id"], "status": "error", "execution_count": None, "messages": [], "failure": f"{type(error).__name__}: {error}"})
