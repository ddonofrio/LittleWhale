---
name: system_one
source: studio/backend/studio_mcp/tools/text.py:290
kind: tool
used: Listed with its description to every agent connected to Unsloth Studio's MCP server, and to Unsloth Studio chat when its built-in Unsloth Studio tools are on.
---

Ask Unsloth Studio's decision model (SystemOne) typed questions about a state, given as text or JSON. ``questions`` maps a name you pick to {"type", "instructions", "criteria"}, for example {"urgent": {"type": "noul", "instructions": "Does this need a reply within the hour?"}}. "noul" is yes or no and answers a probability; "choice" needs criteria mapping each option name to a description; "score" needs criteria listing 1 to 10 levels, lowest first. ``images`` (at most 4, PNG or JPEG) need a Clef model. ``model`` "default" uses the model picked in Settings. The Decision API must be on (Settings > API).

## Parameters

- state (required): [no description]
- questions (required): [no description]
- images: [no description]
- images[]: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_url`` (data:image/png|jpeg|webp;base64,...), ``gallery_id`` (an image in the Unsloth Studio Images gallery) or ``video_id`` (one frame of a clip in the Unsloth Studio Video gallery, picked by ``frame``: "first", "last" or seconds from the start; default "first"). Inline data rides in the MCP request, which is limited to 4 MiB.
- model: [no description]
