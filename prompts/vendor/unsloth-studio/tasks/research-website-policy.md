---
name: Deep Research website policy
source: studio/backend/core/inference/web_access_policy.py:147
kind: task
used: Appended to the Deep Research planner and decision system prompts when the run has allowed or blocked domains.
---

Website access limits are enforced by the application.
Only search or fetch these domains and their subdomains: {{allowed}}. Do not propose, cite, or attempt any other website.
Never search or fetch these domains or their subdomains: {{blocked}}.
Blocked search results are unavailable; do not try to work around these limits.

## Notes

The allowed-domains line appears only with allowed domains and the blocked-domains line only with blocked domains; each list is joined with `, `.
