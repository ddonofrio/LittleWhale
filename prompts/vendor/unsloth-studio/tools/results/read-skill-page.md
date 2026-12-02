---
name: Read skill result
source: studio/backend/core/inference/skills.py:1356
kind: tool
used: Returned by read_skill: a page of the skill resource, with a continuation hint when more remains, or a file listing when the resource is not found.
---

## Page

Skill: {{name}}
Resource: {{resource}}
Characters: {{offset}}-{{end}} of {{length}}

{{content}}

## More remains

(appended to the page)

Resource continues. Call read_skill again with name="{{name}}", resource="{{resource}}", offset={{end}}.

## Resource not found

Error: Skill resource '{{path}}' was not found in the skill's folder. Chat attachments are not skill resources. Files in this skill: {{files}}.

## Notes

The not-found text is at skills.py:1314; the file listing is dropped when the skill folder has no files or when the result does not fit the context.
