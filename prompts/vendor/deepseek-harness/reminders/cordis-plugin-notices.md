---
name: Cordis dynamic plugin notices
source: packages/extensions/cordis-host-runner/src/index.ts:1042, packages/extensions/cordis-host-runner/src/index.ts:1071, packages/extensions/cordis-host-runner/src/index.ts:1090, packages/extensions/cordis-host-runner/src/index.ts:1115, packages/extensions/cordis-host-runner/src/index.ts:1149, packages/extensions/cordis-host-runner/src/index.ts:252, packages/extensions/cordis-host-runner/src/index.ts:506, packages/extensions/cordis-host-runner/src/index.ts:1280
kind: context
used: Steered or injected into the owning agent when a model-requested Cordis plugin run settles, when a running plugin's Client render, Host handler, or guard fails, and when the user runs, stops, or removes a plugin from the Cordis panel.
---

## Model-requested run succeeded

Cordis {{pending.mode}} {{identity}} completed successfully. currentPackageId is {{currentPackageId}}. Continue using the running Plugin.

## Model-requested run rejected by the user

The user rejected Cordis {{pending.mode}} {{identity}}. Do not request the same activation again unless the user asks.

## Model-requested run failed

Cordis {{pending.mode}} {{identity}} failed after the runner returned {{returnedStatus}}: {{settled.reason}}
{{errorDetails}}
currentPackageId: {{currentPackageId}}
nextPackageId: {{nextPackageId}}
Report the failure to the user; the definition can be managed through the Cordis panel.

## Client render failure

Cordis Client UI {{plugin.pluginId}}/{{definition.packageId}} ({{pluginRunId}}) failed while rendering Slot "{{failure.slot}}" after activation.
{{errorDetails}}
entryAbdicated: {{failure.abdicated}}
Report the Client render failure to the user; the definition can be stopped through the Cordis panel.

## Host handler failure

Cordis Host handler {{plugin.pluginId}}/{{run.packageId}} ({{run.pluginRunId}}) failed when the Client called host.call({{JSON.stringify(method)}}).
{{errorDetails}}
The Plugin remains running. Report the Host handler failure to the user. If the handler needs a Service, either declare that Service in the returned Plugin inject list or read it with ctx.get(name) and handle undefined.

## Guard rejection

Cordis {{platform}} guard rejected runtime code in {{plugin.pluginId}}/{{run.packageId}} ({{run.pluginRunId}}) after activation.
{{errorDetails}}
The Plugin remains running. Report the guard rejection to the user; it can be stopped through the Cordis panel.

## User ran the plugin manually, success

The user manually ran Cordis Plugin {{pluginId}}, Package {{settled.packageId}}, as {{settled.pluginRunId}}. The activation succeeded; currentPackageId is {{settled.currentPackageId}}.

## User ran the plugin manually, failure

The user manually ran Cordis Plugin {{pluginId}}, Package {{attempt.packageId}}, as {{attempt.pluginRunId}}, but it failed: {{settled.reason}}
{{errorDetails}}
currentPackageId: {{currentPackageId}}
nextPackageId: {{nextPackageId}}

## User stopped the plugin

The user stopped Cordis Plugin {{pluginId}}. Its Packages remain defined; currentPackageId is {{currentPackageId}}.

## User removed the plugin

The user removed Cordis Plugin {{pluginId}} and all of its Packages. The Plugin no longer exists.

## Placeholders

{{identity}}: `{{pluginId}}/{{packageId}} ({{pluginRunId}})`.
{{returnedStatus}}: `awaiting-approval` when the run required approval, otherwise `starting`.
{{errorDetails}}: `message: {{failure.message}}`, followed by `stack:` and the stack on new lines when a stack is known.
{{currentPackageId}}, {{nextPackageId}}: package ids, or `none`.
In the manual-failure notice, the `, Package …, as …` part is omitted when no attempt is recorded.
