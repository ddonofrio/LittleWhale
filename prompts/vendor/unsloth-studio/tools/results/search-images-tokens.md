---
name: Image search tokens
source: studio/backend/core/inference/search_images.py:224
kind: tool
used: Appended to web_search results when images are found; the by-subject variant is used when the model passed image_queries.
---

## Images from a search

Images from this search. To show one, write its token exactly as given, e.g. [[img:{{id}}]], on its own line after the text it illustrates. Use only these tokens, and only where the image clearly matches. For a picture of a specific thing you name, call web_search with image_queries instead.
- [[img:{{id}}]] {{title}} — {{domain}}

## Images by subject (image_queries)

Images by subject. To show one, write its token exactly as given, e.g. [[img:{{id}}]], on its own line directly under the text about that subject. Use only these tokens; one per subject is enough.

{{subject}}:
- [[img:{{id}}]] {{title}} — {{domain}}

## Notes

The by-subject variant comes from studio/backend/core/inference/tools.py:19503; subjects with no match read `{{subject}}: no image found`.
