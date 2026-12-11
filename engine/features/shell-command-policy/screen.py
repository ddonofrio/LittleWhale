# SPDX-License-Identifier: AGPL-3.0-only
# The code safety screen of the shell-command-policy feature: reads Python source on stdin and prints, as JSON, the
# reasons it is unsafe ({"reasons": [...]}) or that it does not parse ({"syntaxError": "..."}). It runs nothing.
# The blocked command names come as JSON in argv[1].
#
# Reduced from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/tools.py,
# `_check_signal_escape_patterns` and `_check_code_safety`: shell escapes that invoke a blocked command or a
# non-literal shell command, signal and timer tampering, and literal cloud-metadata hosts. The descriptions are
# Studio's.
import ast
import json
import shlex
import sys

SHELL_FUNCS = {
    "os.system", "os.popen", "os.popen2", "os.popen3", "os.popen4", "os.execl", "os.execle", "os.execlp", "os.execlpe",
    "os.execv", "os.execve", "os.execvp", "os.execvpe", "os.spawnl", "os.spawnle", "os.spawnlp", "os.spawnlpe", "os.spawnv",
    "os.spawnve", "os.spawnvp", "os.spawnvpe", "os.posix_spawn", "os.posix_spawnp", "subprocess.run", "subprocess.call",
    "subprocess.check_call", "subprocess.check_output", "subprocess.Popen", "subprocess.getoutput",
    "subprocess.getstatusoutput", "pty.spawn", "commands.getoutput", "commands.getstatusoutput",
}
STRING_SHELL_FUNCS = {"os.system", "os.popen", "os.popen2", "os.popen3", "os.popen4", "subprocess.getoutput", "subprocess.getstatusoutput"}
METADATA_HOSTS = ("169.254.169.254", "metadata.google.internal", "100.100.100.200", "fd00:ec2::254")


def full_name(node):
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if isinstance(node, ast.Name):
        parts.append(node.id)
        return ".".join(reversed(parts))
    return None


def literal(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def words_of(node):
    text = literal(node)
    if text is not None:
        try:
            return shlex.split(text)
        except ValueError:
            return text.split()
    if isinstance(node, (ast.List, ast.Tuple)):
        values = [literal(item) for item in node.elts]
        return values if all(value is not None for value in values) else None
    return None


def screen(code, blocked):
    tree = ast.parse(code)
    imported = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module:
            for alias in node.names:
                imported[alias.asname or alias.name] = f"{node.module}.{alias.name}"
        elif isinstance(node, ast.Import):
            for alias in node.names:
                imported[alias.asname or alias.name] = alias.name
    reasons = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and any(host in node.value for host in METADATA_HOSTS):
            reasons.append("Blocked: cloud-metadata host")
        if not isinstance(node, ast.Call):
            continue
        name = full_name(node.func)
        if name is None:
            continue
        head, _, rest = name.partition(".")
        name = f"{imported.get(head, head)}{'.' + rest if rest else ''}"
        if name in ("signal.signal",) and node.args and "SIGALRM" in ast.dump(node.args[0]):
            reasons.append("Overrides SIGALRM handler")
        elif name == "signal.setitimer":
            reasons.append("Manipulates ITIMER_REAL timer")
        elif name == "signal.alarm":
            reasons.append("Manipulates alarm timer")
        elif name in ("signal.pthread_sigmask", "signal.sigprocmask"):
            reasons.append("Modifies signal mask (may block SIGALRM)")
        if name not in SHELL_FUNCS:
            continue
        if any(keyword.arg is None for keyword in node.keywords):
            reasons.append(f"{name}() called with dynamic **kwargs")
            continue
        hits = set()
        for arg in node.args:
            words = words_of(arg)
            if words:
                hits.update(word.rsplit("/", 1)[-1] for word in words if word.rsplit("/", 1)[-1] in blocked)
        if hits:
            reasons.append(f"{name}() invokes blocked command(s): {', '.join(sorted(hits))}")
            continue
        shell = next((keyword.value for keyword in node.keywords if keyword.arg == "shell"), None)
        runs_shell = shell is not None and not (isinstance(shell, ast.Constant) and not shell.value)
        if name in STRING_SHELL_FUNCS or runs_shell:
            if any(words_of(arg) is None for arg in node.args):
                reasons.append(f"{name}() called with non-literal shell command (potential shell escape)")
    return list(dict.fromkeys(reasons))


def main():
    blocked = set(json.loads(sys.argv[1])) if len(sys.argv) > 1 else set()
    code = sys.stdin.read()
    try:
        reasons = screen(code, blocked)
    except SyntaxError as error:
        print(json.dumps({"syntaxError": str(error)}))
        return
    print(json.dumps({"reasons": reasons}))


main()
