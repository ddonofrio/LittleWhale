---
name: Sandbox download and chmod hints
source: studio/backend/core/inference/tools.py:794
kind: tool
used: Returned with a refused terminal command when curl, wget or chmod is used in a form the OS sandbox or the Windows isolated Terminal does not allow.
---

## OS sandbox, curl or wget

In the OS sandbox curl and wget run only as a plain download: common options, http(s) URLs, no $ or globs, piped only into head, tail, jq, grep, wc, cat or a checksum tool. Run the download as its own command, then unpack or run it in the next one.

## Windows isolated Terminal, curl or wget

In the isolated Terminal curl and wget run only as a plain download: common options, http(s) URLs, double quotes only, no %, ^, !, ; or pipe, so a URL containing % cannot be fetched here. Use curl -L for HTTP(S) redirects. Run the download as its own command, then unpack or run it in the next one.

## OS sandbox, chmod

In the OS sandbox chmod runs only as a plain `chmod MODE FILE...`: no -R, globs, $ or xargs.
