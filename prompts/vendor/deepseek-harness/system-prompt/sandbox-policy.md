---
name: Sandbox file policy
source: packages/sandbox/sandbox-policy/src/index.ts:62, packages/sandbox/sandbox-policy/src/index.ts:185
kind: context
used: Registered as runtime context `sandbox:policy` (order SANDBOX_POLICY, 110) by the sandbox-policy service; renders the Session's current file-sandbox mode in the runtime-context snapshot.
---

## Mode read-only

Current DSH file policy: read-only. Any available operation enforced by the DSH file sandbox cannot modify files in the standing mode. Do not refuse a required modification from this policy alone: try an available tool normally and follow any denial and escalation guidance it returns.

## Mode workspace-write

Current DSH file policy: workspace-write. Any available operation enforced by the DSH file sandbox may modify files under the session workspace: {{JSON.stringify(workspaceRoot)}}.{{extra}} Some platform temporary areas may also be writable.

## Mode danger-full-access

Current DSH file policy: danger-full-access. The DSH file sandbox does not restrict file modifications by available operations.

## Without an agent Session

The context renders empty text.

## Placeholders

{{JSON.stringify(workspaceRoot)}}: JSON-quoted absolute path of the session workspace.
{{extra}}: empty when no additional writable directories are configured or granted; otherwise ` Additional writable directories: {{JSON.stringify(additionalWritableRoots)}}. On Windows, these additional grants apply to file tools only, not sandboxed processes.` (with a leading space).
