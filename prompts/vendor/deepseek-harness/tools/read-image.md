---
name: read_image tool
source: packages/fs/tool-fs/src/read-image.ts:289
kind: tool
used: Tool schema sent to the model when tool-fs is loaded with readImage enabled and an attachment store is mounted.
---

Read a PNG/JPEG/WebP/GIF file and return the image itself. Large images are downscaled automatically; do not install image libraries or create thumbnails to inspect an image.

## Parameters

- file_path: Path to the image file, resolved by the filesystem backend.
