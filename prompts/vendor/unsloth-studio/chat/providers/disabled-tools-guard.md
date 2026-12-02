---
name: Disabled tools guard
source: studio/frontend/src/features/chat/api/chat-adapter.ts:5691
kind: system
used: Added by the chat frontend to the leading system message for Anthropic and OpenAI provider chats when some provider-hosted tools (web search/fetch, code execution) are turned off for the turn.
---

## No web, code execution, or image generation

You do not have {{webLabel}}, code execution, or image generation tools in this conversation. Answer from your own knowledge. If a request genuinely requires tool use, live data fetch, running code, or image generation, inform the user that you do not have access to these capabilities. Do not return tool-call syntax inside your response.

## No web or code execution (image generation on)

You do not have {{webLabel}} or code execution tools in this conversation. You may still use image generation tools when they are available and useful. If a request genuinely requires live data fetch or running code, inform the user that you do not have access to these capabilities. Do not return tool-call syntax inside your response.

## No web (code execution or image generation on)

You do not have {{webLabel}} tools in this conversation. You may still use {{availableTools}} tools when they are available and useful. If a request genuinely requires live data fetch or web search tool use, inform the user that you do not have access to these capabilities. Do not return tool-call syntax inside your response.

## No code execution (web on)

You do not have code execution tools in this conversation. You may still use {{availableTools}} tools when they are available and useful. If a request genuinely requires running code or code execution tool use, inform the user that you do not have access to these capabilities. Do not return tool-call syntax inside your response.

## Notes

- `webLabel` is `web search or web fetch` when the provider ships web fetch, otherwise `web search`.
- `availableTools` joins the still-enabled capabilities (`code execution`, `image generation`, or the web label) with " and ". In the "No web" branch the "You may still use" sentence is omitted when none remain.
- Appended to the first system message after a blank line, or inserted as a new system message.
