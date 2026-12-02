---
name: View image tool
source: studio/backend/core/inference/view_image.py:18
kind: tool
used: Offered when the view_image tool is enabled and the loaded model supports vision.
---

Open an existing image in this conversation's working directory and see its pixels. Use this to inspect screenshots, plots, or other images, including files you created with Python or terminal. Accepts a relative path or an absolute path inside the working directory. Files outside it are not accessible, even with Full access.

## Parameters

- path (required): Path to the image file
