---
name: list_media
source: studio/backend/studio_mcp/tools/library.py:180
kind: tool
used: Listed with its description to every agent connected to Unsloth Studio's MCP server, and to Unsloth Studio chat when its built-in Unsloth Studio tools are on.
---

List earlier work saved in Unsloth Studio, newest first: images, audio clips, videos, transcripts or saved voices. Each row has its id, which other tools take as gallery_id, clip_id, video_id or voice_id, and for images, audio and videos a download_url that works without the API key for about an hour. Pass next_cursor back as cursor for the next page; image and video pages count rows, so deleting items between calls can shift them by a row.

## Parameters

- kind (required): Which Unsloth Studio library to list.
- limit: Items per page.
- cursor: next_cursor from the previous page of the same kind.
