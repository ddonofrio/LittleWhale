---
name: Build a dataset and train
source: studio/backend/studio_mcp/prompts.py:177
kind: preset
used: Returned by the MCP prompt build_dataset_and_train (title "Build a dataset and train") when an agent connected to /mcp requests it with a goal and an optional base model; {{facts}} is read live from Unsloth Studio, and the whole text is capped at 4000 characters.
---

Build a dataset and fine-tune a model with Unsloth Studio.
Goal: {{goal}}

What Unsloth Studio has now:
{{facts}}

Steps:
1. {{pick}}
2. Find data with datasets(action="list"), or datasets(action="download", repo_id=<Hub id>), and check it with datasets(action="check_format", name=<dataset>).
3. To make data instead, write a Data Recipe, check it with run_recipe(recipe=<recipe>, mode="validate"), try mode="preview", then run mode="full" and follow get_job(kind="recipe") until Unsloth Studio has saved the dataset.
4. Build the training config and check it with start_training(config=<config>, validate_only=true), which starts nothing in Unsloth Studio.
5. Call start_training(config=<config>) and poll studio_status until Unsloth Studio reports the run finished.
6. Find the run with list_training_runs(include_checkpoints=true).
7. Call export_model(checkpoint=<run>, format="gguf", save_directory=<folder>) and follow get_job(kind="export") until Unsloth Studio has written it.

## {{pick}}: base_model given

Start from {{base}}; list_models(model="{{base}}") returns Unsloth Studio's training defaults for it.

## {{pick}}: base_model empty

Pick a small base model: a downloaded one below, or a Hugging Face id such as unsloth/Qwen3-0.6B.

## {{facts}}: every read failed

Unsloth Studio could not be read from here: call studio_status and list_models(source="catalog") first.

## {{facts}}: otherwise

{{gpu_line}}
{{loaded_line}}
Downloaded models (Unsloth Studio, at most 5 each):
- llm: {{id}} (loaded), {{id}}, ...

## {{gpu_line}} and {{loaded_line}}: studio_status could not be read

Unsloth Studio could not be read from here: call studio_status and list_models(source="catalog") first.

## {{gpu_line}}: GPU memory known

Unsloth Studio free GPU memory: GPU {{index}} {{free}} GB free of {{total}} GB; ...

## {{gpu_line}}: no GPU memory reported

Unsloth Studio reports no GPU memory right now; check studio_status before loading.

## {{loaded_line}}: models loaded

Unsloth Studio has loaded: {{model_ids}}.

## {{loaded_line}}: nothing loaded

Unsloth Studio has no model loaded.

## Downloaded line: none downloaded

- llm: none downloaded in Unsloth Studio yet; start_training downloads a Hugging Face id.

## Downloaded line: listing failed

- llm: unknown; call list_models(kind="llm") yourself.

## Description and arguments

Build a training dataset with Unsloth Studio, fine-tune a model on it and export the result.

Args:
    goal: What the fine-tuned model should do.
    base_model: A Hugging Face model id to start from; leave empty to pick one.

- goal (required): What the fine-tuned model should do.
- base_model: A Hugging Face model id to start from; leave empty to pick one. (default "")

## Notes

{{goal}} is the argument stripped and clipped to 800 characters plus "…"; {{base}} is base_model stripped. The prompt is offered only to the AGENT profile and hidden while studio_status or list_models is turned off.
