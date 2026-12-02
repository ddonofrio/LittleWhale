---
name: Persistent bash tool description (minimal presets)
source: packages/bundle/web-app/presets/minimal.patch.yml:52, packages/bundle/sdk-minimal/cordis.patch.yml:139
kind: tool
used: Replaces the default description of the persistent `bash` tool (see tools/bash-persistent.md) in the web-app `minimal` preset and the sdk-minimal bundle, on non-Windows platforms; the parameters are unchanged.
---

Run commands in a bash shell
* When invoking this tool, the contents of the "command" parameter does NOT need to be XML-escaped.
* Network access depends on the task environment. Prefer configured mirrors/proxies when they are available.
* State is persistent across command calls and discussions with the user.
* To inspect a particular line range of a file, e.g. lines 10-25, try 'sed -n 10,25p /path/to/the/file'.
* Please avoid commands that may produce a very large amount of output.
* Please run long lived commands in the background, e.g. 'sleep 10 &' or start a server in the background.
