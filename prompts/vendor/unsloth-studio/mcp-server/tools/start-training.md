---
name: start_training
source: studio/backend/studio_mcp/tools/training.py:186
kind: tool
used: Listed only to agents connected to Unsloth Studio's MCP server (AGENT profile); the chat profile withholds it because a run outlives the call.
---

Start a training job and return at once.
This starts real GPU work, so build the config first and check it with ``validate_only`` true, which starts nothing and returns the resolved config without paths or secrets, for example {"kind": "llm", "config": {...}, "validate_only": true}.
Training keeps running after this returns; follow it with get_job(kind="training", wait_s=50) (kind "diffusion_training" for kind "diffusion"), and an export with get_job(kind="export", wait_s=50).

kind "llm": ``config`` is the Unsloth Studio training request.
The minimum is {"model_name": a Hugging Face model repo id (not a GGUF; it is downloaded when training starts), "training_type": "LoRA/QLoRA" | "Full Finetuning" | "Continued Pretraining", "format_type": "auto" | "alpaca" | "chatml" | "sharegpt" | "conversational" | "raw", "hf_dataset": a Hugging Face dataset repo id}.
Instead of hf_dataset, "local_datasets" takes the ref values datasets(action="upload") and datasets(action="list") return.
Common options: max_steps or num_epochs, learning_rate (a string such as "2e-4"), batch_size, gradient_accumulation_steps, max_seq_length, load_in_4bit, lora_r, lora_alpha, train_split.
list_models with ``model`` returns that model's defaults to start from, and datasets(action="check_format") detects the dataset's format: use it when it is one of the format_type values above, otherwise "auto" (image and audio datasets included).
hf_token for a gated model goes in the config.

Text-to-speech: Unsloth Studio trains unsloth/orpheus-3b-0.1-ft, sesame/csm-1b, unsloth/Spark-TTS-0.5B and unsloth/Llama-OuteTTS-1.0-1B, on a CUDA GPU only (not on Apple Silicon).
The dataset needs an audio column ("audio" or "speech") and a text column ("text", "sentence", "transcript" or "transcription"), plus an optional speaker column ("source" or "speaker_id"); name other columns with "custom_format_mapping": {"<column>": "audio" | "text" | "speaker_id"}.
Set "is_dataset_audio": true and "format_type": "auto"; validate_only sets is_dataset_audio for these models and refuses GGUF, audio.cpp and other text-to-speech models it can't train.
GGUF and audio.cpp text-to-speech models, such as Qwen3-TTS and Breeze, can't be trained.
An audio dataset comes in through hf_dataset; uploads take CSV, JSON, JSONL and Parquet files only.

kind "diffusion": an image LoRA; ``config`` is the image training request, and ``data_dir`` names an image dataset in Unsloth Studio, such as the name datasets(action="upload_images") returns.

One GPU: Unsloth Studio refuses (409) while another training run or an API inference request is in flight, so wait for it to finish.
Starting training unloads the image and video models, and unloads chat, text-to-speech and speech-to-text models only when they don't fit beside it (speech-to-text first).
When it finishes, load the result with load_model(checkpoint=…), or export_model it and load that with load_model(export=…), then chat or generate_audio with it.
The result's ``start_request_id`` cancels a start that has not begun (cancel kind "training_start"); ``job_id`` stops a running job (cancel kind "training", or "diffusion_training" for kind "diffusion", whose progress is studio_status's ``diffusion_training``).

## Parameters

- config (required): [no description]
- kind: [one of: "llm", "diffusion"]
- validate_only: [no description]
