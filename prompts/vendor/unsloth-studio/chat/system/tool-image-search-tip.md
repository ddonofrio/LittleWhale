---
name: Image search tip
source: studio/backend/routes/inference.py:6058
kind: system
used: Added to the tool nudge when the Search images setting is on and web_search carries the image_queries parameter.
---

When your answer names specific things worth seeing (breeds, products, places, dishes, people), call web_search with image_queries listing those exact names, one per entry, never a list title. If you only know the names after writing the list, write the answer first, then call web_search with image_queries alone. Put each returned [[img:...]] token on its own line directly under its item.
