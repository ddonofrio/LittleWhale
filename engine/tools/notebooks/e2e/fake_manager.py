# A stand-in for ipykernel's in-process kernel manager, for the notebooks family's end-to-end tests on a machine
# without Jupyter: the tests place it in the environment as `ipykernel/inprocess/manager.py`, where kernel.py's
# `from ipykernel.inprocess.manager import InProcessKernelManager` finds it. It runs each cell with exec in one
# namespace, so variables persist; what the cell prints is a stdout stream, a final expression an execute_result,
# and an exception an error, as a real kernel would send them. It is not a Jupyter kernel.
import ast
import contextlib
import io
import traceback


class _Channel:
    def __init__(self):
        self.messages = []

    def get_msgs(self):
        found, self.messages = self.messages, []
        return found


class _Kernel:
    language_info = {"name": "python"}


class _Client:
    def __init__(self):
        self.iopub_channel = _Channel()
        self._namespace = {}
        self._count = 0
        self._reply = None

    def start_channels(self):
        pass

    def execute(self, code):
        self._count += 1
        msg_id = f"run-{self._count}"
        parent = {"msg_id": msg_id}
        out = io.StringIO()
        status = "ok"
        result = None
        try:
            tree = ast.parse(code)
            last = tree.body.pop() if tree.body and isinstance(tree.body[-1], ast.Expr) else None
            with contextlib.redirect_stdout(out):
                exec(compile(tree, "<cell>", "exec"), self._namespace)
                if last is not None:
                    result = eval(compile(ast.Expression(last.value), "<cell>", "eval"), self._namespace)
        except Exception as error:  # noqa: BLE001 - reported as the cell's error
            status = "error"
            self._publish(parent, "stream", {"name": "stdout", "text": out.getvalue()}) if out.getvalue() else None
            self._publish(parent, "error", {"ename": type(error).__name__, "evalue": str(error), "traceback": traceback.format_exception(type(error), error, error.__traceback__)})
        else:
            if out.getvalue():
                self._publish(parent, "stream", {"name": "stdout", "text": out.getvalue()})
            if result is not None:
                self._publish(parent, "execute_result", {"data": {"text/plain": repr(result)}, "metadata": {}, "execution_count": self._count})
        self._reply = {"content": {"status": status, "execution_count": self._count}}
        return msg_id

    def _publish(self, parent, msg_type, content):
        self.iopub_channel.messages.append({"msg_type": msg_type, "content": content, "parent_header": parent})

    def get_shell_msg(self, timeout=None):
        return self._reply


class InProcessKernelManager:
    def start_kernel(self):
        self.kernel = _Kernel()

    def client(self):
        return _Client()
