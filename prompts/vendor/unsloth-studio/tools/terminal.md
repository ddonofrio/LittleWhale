---
name: Terminal tool
source: studio/backend/core/inference/tools.py:13756
kind: tool
used: Offered to the chat model when the terminal tool is enabled; the wording depends on the host OS, the shell Studio resolves, the Windows isolated profile, and whether Full access (bypass permissions) is on.
---

## Sandboxed, POSIX (Linux, macOS)

Execute a terminal command and return stdout/stderr. Read and write files using relative paths in the current working directory, which persists for this conversation; absolute paths like /mnt/data or /tmp/outputs do not exist. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path.

## Sandboxed, Windows with bash (Git for Windows)

Execute a terminal command and return stdout/stderr. You are on Windows, and this runs on the user's own machine. Read and write files using relative paths in the current working directory, which persists for this conversation. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path. The shell is bash (Git for Windows), and native Windows programs are available; a program you start detached opens a window on the user's desktop.

## Sandboxed, Windows with cmd

Execute a terminal command and return stdout/stderr. You are on Windows, and this runs on the user's own machine. Read and write files using relative paths in the current working directory, which persists for this conversation. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path. The shell is cmd, not bash: send one command per call, chain with &&, and do not use bash syntax such as multi-line loops or single-quoted arguments.

## Sandboxed, Windows isolated Terminal (cmd_isolated)

Execute a terminal command and return stdout/stderr. You are on Windows, and this runs on the user's own machine. Read and write files using relative paths in the current working directory, which persists for this conversation. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path. The shell is cmd, running isolated, not bash: send one command per call, chain with &&, use double quotes only, and use relative paths. git, when installed, runs without hooks, a pager or an editor, so pass -m to git commit.

## Full access, POSIX (Linux, macOS)

Execute a terminal command and return stdout/stderr. Read and write files using relative paths in the current working directory, which persists for this conversation. This runs wherever Unsloth Studio is running, which may be a remote host or a container with only some paths mounted. The code sandbox is disabled, so absolute paths do resolve as the shell resolves them. Python you launch from here is the exception: it loads the same shim as the python tool and gets the same rewrites, so a create under a directory that does not exist lands in the working directory. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path.

## Full access, Windows with bash (Git for Windows)

Execute a terminal command and return stdout/stderr. You are on Windows, and this runs wherever Unsloth Studio is running, which may be a remote host or a container with only some paths mounted. The code sandbox is disabled, so absolute paths do resolve as the shell resolves them. Python you launch from here is the exception: it loads the same shim as the python tool and gets the same rewrites, so a create under a directory that does not exist lands in the working directory. Read and write files using relative paths in the current working directory, which persists for this conversation. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path. The shell is bash (Git for Windows), and native Windows programs are available; a program you start detached opens a window on that machine's desktop, which the user sees only if they are sitting at it.

## Full access, Windows with cmd

Execute a terminal command and return stdout/stderr. You are on Windows, and this runs wherever Unsloth Studio is running, which may be a remote host or a container with only some paths mounted. The code sandbox is disabled, so absolute paths do resolve as the shell resolves them. Python you launch from here is the exception: it loads the same shim as the python tool and gets the same rewrites, so a create under a directory that does not exist lands in the working directory. Read and write files using relative paths in the current working directory, which persists for this conversation. Any file you create here is kept and shown to the user with a download link, so name the files you created in your reply -- by file name only, since you do not know their absolute path. The shell is cmd, not bash: send one command per call, chain with &&, and do not use bash syntax such as multi-line loops or single-quoted arguments.

## Parameters

- command (required): The command to run
