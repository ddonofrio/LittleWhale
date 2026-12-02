---
name: Web search tool
source: packages/opencode/src/tool/websearch.txt
kind: tool
used: Sent as the description of the `websearch` tool when web search is enabled for the provider or config; Kilo replaces {{year}} with the current year.
---

- Search the web using the session's web search provider - performs real-time web searches and can scrape content from specific URLs
- Provides up-to-date information for current events and recent data
- Supports configurable result counts and returns the content from the most relevant websites
- Use this tool for accessing information beyond knowledge cutoff
- Searches are performed automatically within a single API call

Usage notes:
  - Supports live crawling modes when available: 'fallback' (backup if cached unavailable) or 'preferred' (prioritize live crawling)
  - Search types when available: 'auto' (balanced), 'fast' (quick results), 'deep' (comprehensive search)
  - Configurable context length for optimal LLM integration
  - Domain filtering and advanced search options available

The current year is {{year}}. You MUST use this year when searching for recent information or current events
- Example: If the current year is 2026 and the user asks for "latest AI news", search for "AI news 2026", NOT "AI news 2025"

## Parameters

- query: Websearch query
- numResults: Number of search results to return (default: 8, maximum: 10)
- livecrawl: Live crawl mode - 'fallback': use live crawling as backup if cached content unavailable, 'preferred': prioritize live crawling (default: 'fallback')
- type: Search type - 'auto': balanced search (default), 'fast': quick results, 'deep': comprehensive search
- contextMaxCharacters: Maximum characters for context string optimized for LLMs (default: 10000)
