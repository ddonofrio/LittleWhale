---
name: Generate image tool
source: studio/backend/core/inference/generate_image_tool.py:38
kind: tool
used: Offered when generate_image is enabled and a text-to-image model is loaded (or the chat may swap one in); size bounds, negative_prompt and loras depend on the loaded model.
---

## Chat model swap off (default)

Generate one image with the image model loaded in Unsloth Studio. Write the full prompt yourself from the user's request: subject, setting, style, lighting and composition. Steps and guidance follow the loaded model's own defaults; the size defaults to 1024x1024. It never loads or unloads a model. {{prompt_hint}}

## Chat model swap on

Generate one image with the image model loaded in Unsloth Studio. Write the full prompt yourself from the user's request: subject, setting, style, lighting and composition. Steps and guidance follow the loaded model's own defaults; the size defaults to 1024x1024. {{prompt_hint}}

## prompt_hint by loaded model family

- FLUX.1 Kontext: Write the change you want as an instruction, such as "make the sky orange", not a description of the whole picture.
- Qwen-Image-Edit: Write the change you want as an instruction, not a description of the whole picture. With several input images, refer to them as Image 1, Image 2 and so on.
- Qwen-Image 2.1: Describe the image, or give an edit instruction over the input images and refer to them as Image 1, Image 2. For a transparent background, start with "This is an RGBA image with transparency."
- Ideogram 4: Ideogram 4 follows long, descriptive prompts, and text in quotes renders as lettering.
- MOSS-Image: MOSS-Image reads plain captions, tag lists or JSON layouts; raise CFG (3 to 6) for short prompts.
- MiniMax-H3-Image: MiniMax-H3-Image follows long, complete descriptions of the whole image. For edits, refer to the inputs as <Picture 1>, <Picture 2> and say what to keep and what to change.

## Parameters

- prompt (required): The full image prompt.
- width: Width in pixels, {{min_side}} to {{max_side}}, a multiple of {{multiple}}[, at most {{max_pixels}} pixels in total]. Default 1024.
- height: Height in pixels, {{min_side}} to {{max_side}}, a multiple of {{multiple}}[, at most {{max_pixels}} pixels in total]. Default 1024.
- seed: Seed for a repeatable image. Random when omitted.
- negative_prompt: What the image should not show. (only when the loaded model supports negative prompts)
- loras: Optional LoRA adapters installed in Unsloth Studio for the loaded image model. Use them only when the user asks for one or its style clearly fits the request. The list replaces the adapters the model was loaded with for this image; omit it to keep those. Weight 0 to 2; 0 turns an adapter off. Available: {{lora_list}}. (only when adapters are available)
- loras[].id (required): (enum of available adapter ids)
- loras[].weight: (number, 0 to 2)

## Notes

prompt_hint (from studio/backend/core/inference/diffusion_families.py) is appended only when the loaded family defines one. Each {{lora_list}} entry reads `{{id}} ({{name}}), default weight {{weight}}, trigger "{{trigger}}" (put it in the prompt)`, joined with "; "; the name and trigger parts appear only when they exist.
