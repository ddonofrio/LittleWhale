---
name: Python tool
source: studio/backend/core/inference/tools.py:13737
kind: tool
used: Offered to the chat model when the code execution (python) tool is enabled; the wording depends on the host OS and on whether Full access (bypass permissions) is on.
---

## Sandboxed, POSIX (Linux, macOS)

Execute Python code in a sandbox and return stdout/stderr. Read and write files using relative paths in the current working directory, which persists for this conversation; absolute paths like /mnt/data or /tmp/outputs do not exist. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path.

## Sandboxed, Windows

Execute Python code in a sandbox and return stdout/stderr. You are on Windows, and this runs on the user's own machine. Read and write files using relative paths in the current working directory, which persists for this conversation. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path.

## Full access, POSIX (Linux, macOS)

Execute Python code and return stdout/stderr. Read and write files using relative paths in the current working directory, which persists for this conversation. This runs wherever Unsloth Studio is running, which may be a remote host or a container with only some paths mounted. The code sandbox is disabled, so absolute paths under a directory that exists do resolve. Two different rewrites apply when the directory does not exist: under a code-interpreter convention prefix (/mnt/data, /mnt/outputs, /tmp/outputs, /home/sandbox, /workspace) the rest of the path is kept relative to the working directory, replacing any file already sitting there; under any other missing directory only the base name is kept, and the write fails outright if that name is taken by an unrelated file, though rewriting the same absolute path just replaces what your own earlier call left there. The convention rewrite covers open() and the mkdir calls; the other covers open() alone, so os.makedirs under a missing parent outside those prefixes is not rewritten and attempts the real host path, which then succeeds or fails on the filesystem's own permissions. Neither touches os.rename or os.symlink, which simply fail, and a helper such as shutil.copy can write the rewritten file and still raise on a later step. Report where a file actually landed rather than the path you asked for. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path.

## Full access, Windows

Execute Python code and return stdout/stderr. You are on Windows, and this runs wherever Unsloth Studio is running, which may be a remote host or a container with only some paths mounted. The code sandbox is disabled, so absolute paths under a directory that exists do resolve. Two different rewrites apply when the directory does not exist: under a code-interpreter convention prefix (/mnt/data, /mnt/outputs, /tmp/outputs, /home/sandbox, /workspace) the rest of the path is kept relative to the working directory, replacing any file already sitting there; under any other missing directory only the base name is kept, and the write fails outright if that name is taken by an unrelated file, though rewriting the same absolute path just replaces what your own earlier call left there. The convention rewrite covers open() and the mkdir calls; the other covers open() alone, so os.makedirs under a missing parent outside those prefixes is not rewritten and attempts the real host path, which then succeeds or fails on the filesystem's own permissions. Neither touches os.rename or os.symlink, which simply fail, and a helper such as shutil.copy can write the rewritten file and still raise on a later step. Report where a file actually landed rather than the path you asked for. Read and write files using relative paths in the current working directory, which persists for this conversation. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path.

## Parameters

- code (required): The Python code to run
