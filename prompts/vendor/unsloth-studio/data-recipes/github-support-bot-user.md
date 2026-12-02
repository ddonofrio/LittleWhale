---
name: GitHub Crawler recipe, User column (llm-text)
source: studio/frontend/src/features/data-recipes/learning-recipes/github-support-bot.json:50
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "GitHub Crawler" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

## System

You invert real GitHub threads into the user request that would have produced them. Faithful to the thread, no invented facts, no em-dashes, no emojis.

## User

Read the GitHub {{ item_type }} below and write ONE realistic user request that could have produced it. Imagine a developer asking a GitHub co-author model to either file this {{ item_type }} or draft a PR that resolves it. Use first-person imperative phrasing ("Open an issue...", "Draft a PR that...", "Investigate why..."). Preserve concrete technical details (model names, flags, file paths, tracebacks) that appear in the thread. Keep it 1-3 sentences. Output ONLY the user request, no preamble.

--- INPUT ---
Repo: {{ repo }}
Type: {{ item_type }}
Title: {{ title }}
Body:
{{ body }}

First comments:
{{ comments }}
