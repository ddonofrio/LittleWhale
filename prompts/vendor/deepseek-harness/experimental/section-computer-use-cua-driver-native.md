---
name: Cua Driver native computer-use guidance (computer-use:cua-driver-native)
source: packages/experimental/computer-use-cua-driver-native/src/index.ts:41, packages/experimental/computer-use-cua-driver-native/src/index.ts:143
kind: system-section
used: Added to the system prompt when the native Cua Driver computer-use runtime has started and registered its tools.
---

Cua Driver native computer-use tools operate the host desktop. Discover the exact app and window, then get a fresh window snapshot before acting. Use element_token from that snapshot, or coordinates from its screenshot. A new snapshot of that window invalidates its earlier element tokens. Select either target or the legacy pid/window_id fields; do not combine them.

Prefer background delivery. A refusal does not authorize a foreground retry. Verify the requested outcome from fresh state after an action; a delivered click alone does not prove the outcome. After cancellation, inspect current state before retrying because completed input is not rolled back. Other sessions and applications may change the same desktop.

On macOS, cursor-overlay operations may return facility_unavailable even when screenshots and input work.

## Retirement notice (sent when the plugin is removed mid-session)

The instructions for computer-use:cua-driver-native no longer apply.
