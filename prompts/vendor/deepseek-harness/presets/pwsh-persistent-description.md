---
name: Persistent PowerShell tool description (minimal presets)
source: packages/bundle/web-app/presets/minimal.patch.yml:71, packages/bundle/sdk-minimal/cordis.patch.yml:153
kind: tool
used: Replaces the default description of the persistent `pwsh` tool (see tools/pwsh-persistent.md) in the web-app `minimal` preset and the sdk-minimal bundle, on Windows; the parameters are unchanged.
---

Run commands in a PowerShell shell
* When invoking this tool, the contents of the "command" parameter does NOT need to be XML-escaped.
* You don't have access to the internet via this tool.
* State is persistent across command calls and discussions with the user.
* Use native Windows paths (C:\...) and $env:NAME variables; this is PowerShell, not bash.
* Please avoid commands that may produce a very large amount of output.
* Please run long lived commands in the background, e.g. 'Start-Job' or start a server with Start-Process.
