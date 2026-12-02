---
name: VS Code chat message attachments (review comments, browser feedback, code context)
source: packages/kilo-vscode/webview-ui/src/components/chat/PromptInput.tsx:1799
kind: task
used: Composed into the user message when the user sends a chat message from VS Code with pending review or CI comments, browser element picks, or editor code selections attached; the blocks are joined by blank lines in the order review, browser feedback, push instruction, code context, user draft.
---

## Review comments

From packages/kilo-vscode/src/shared/review-comments.ts:110. The heading is `## CI Feedback` when every comment is CI feedback, otherwise `## Review Comments`; each comment block is followed by a blank line. Snippets are wrapped in a backtick fence one longer than the longest backtick run inside (at least three).

## Review Comments

### Local inline comment

**{{comment.file}}** (line {{comment.line}}):
```
{{comment.selectedText}}
```
{{comment.comment}}

### CI comment

CI feedback: **{{comment.title}}**
{{comment.body}}

### PR comment

The location is `**{{comment.file}}** (line {{comment.line}}), {{kind}}` for file comments and just `{{kind}}` otherwise, where kind is `PR review ({{comment.reviewState}})` or `PR comment`. Each reply is a quoted block preceded by a blank line.

{{at}} by @{{comment.author}} (outdated):
```
{{comment.diffHunk}}
```
{{comment.body}}

> @{{reply.author}}: {{reply.body}}

## Push instruction

From packages/kilo-vscode/src/shared/review-comments.ts:125. Added only when a PR or CI comment is attached and the agentManager.pushFixes setting is not disabled.

When the changes pass local checks, commit them and push to this branch so the pull request updates. Do not force-push.

## Browser feedback

From packages/kilo-vscode/src/shared/browser-feedback.ts:214. One Element block per picked element; the Page line repeats for an element only when its page differs from the first. DOM, Text, HTML, Styles, and Source lines appear only when present.

## Browser Feedback

Page: {{item.title || "Untitled"}} (`{{item.url}}`)

Element {{index + 1}}:
```
{{item.selector}}
```
DOM:
```
{{item.hierarchy.join(" > ")}}
```
Text:
```
{{item.text}}
```
HTML:
```
{{item.html}}
```
Styles: color={{item.styles.color}}, background={{item.styles.backgroundColor}}
Source:
```
{{item.source.file}}:{{item.source.line}}:{{item.source.column}}
```

## Code context

From packages/kilo-vscode/src/shared/code-context.ts:15. One block per attached selection, joined by blank lines.

{{context.filePath}}:{{context.startLine}}-{{context.endLine}}
```
{{context.text}}
```
