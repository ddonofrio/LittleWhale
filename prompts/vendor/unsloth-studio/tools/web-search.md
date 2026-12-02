---
name: Web search tool
source: studio/backend/core/inference/tools.py:13554
kind: tool
used: Offered to the chat model when the web search tool is enabled; the image_queries variant replaces it while the Search images setting is on.
---

## Default

Search the web and fetch page content. Returns snippets for all results. Use the url parameter to fetch full page text from a specific URL.

## Parameters

- query: The search query
- url: A URL to fetch full page content from (instead of searching). Use this to read a page found in search results.

## Search images setting on

Search the web and fetch page content. Returns snippets for all results. Use the url parameter to fetch full page text from a specific URL. To show pictures, pass image_queries: the exact names of the specific things you will mention, one per entry (e.g. ["German Shepherd", "Labrador"]), never a list title. Each returns an [[img:...]] token; put it on its own line under that item. image_queries may also be sent alone after the answer.

## Parameters

- query: The search query
- url: A URL to fetch full page content from (instead of searching). Use this to read a page found in search results.
- image_queries: Specific things to fetch one picture each for, named exactly as in your answer. (array of strings, at most 5)
