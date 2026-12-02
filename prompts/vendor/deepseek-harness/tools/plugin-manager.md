---
name: plugin_manager tool
source: packages/boot/plugin-manager/src/tools.ts:87
kind: tool
used: Tool schema sent to the model when the plugin-manager plugin registers the plugin_manager tool for an agent.
---

List plugins or bundles in the current profile, enable or disable them, install a bundle, or remove an installed bundle. Every action requires danger-full-access permission or approval for this call. Approval does not change the session permission mode. Changes affect every session in this profile. List first to obtain exact identifiers. Package installation can execute allowed build scripts. The application field of a change result is authoritative: applied means the change is in effect and needs no restart; any other value carries nextStep, which says what to do or tell the user. Unmet DSH version requirements (engines.dsh, else DSH peer dependencies) block installation and activation. Version exemptions risk crashes and data loss: warn the user and obtain explicit permission for the exact plugin and runtime versions before granting one.

## Parameters

- action: Management operation. (one of: list_plugins, list_bundles, set_plugin, set_bundle, install_bundle, remove_bundle, list_version_exemptions, set_version_exemption)
- target: Plugin entry id, bundle package name, or installation spec, according to action. For an Official catalog entry, pass list_bundles installTarget.spec to install_bundle.
- enabled: Required for set operations; defaults to true for installation. For set_version_exemption, true grants and false revokes.
- runtimeVersion: For set_version_exemption: exact DSH version from list_version_exemptions. Target must be the manifest package-name@version, not an alias or version range.
- acceptRisk: For granting an exemption: true only after warning the user about possible crashes and data loss and receiving explicit permission for this exact plugin/runtime pair. General installation permission is not enough.
- approvedBuilds: For install_bundle: pass names from pendingBuilds only after the user explicitly approves running their install scripts in the conversation. This grants persistent permission for this profile.
- registry: For install_bundle: the npm registry URL asked first, when the user names one; otherwise the configured registry is asked, and its configured fallbacks while a registry is unreachable.
- offset: Zero-based list offset; defaults to 0.
- limit: List page size, from 1 to 100; defaults to 25.
