---
name: export_model
source: studio/backend/studio_mcp/tools/export.py:67
kind: tool
used: Listed only to agents connected to Unsloth Studio's MCP server (AGENT profile); the chat profile withholds it because the export outlives the call and loads a checkpoint.
---

Export a trained checkpoint and return a job id at once; follow it with get_job(kind="export"). ``checkpoint`` is a name from list_training_runs(include_checkpoints=true): "<run folder>" or "<run folder>/checkpoint-N". ``format``: "gguf" (``quantization_method`` one or a list, e.g. Q4_K_M, Q8_0; ``imatrix`` true uses Unsloth's importance matrix, which the IQ quants such as IQ2_XXS need), "merged" (LoRA merged into 16-bit weights), "lora" (the adapter only) or "base". ``save_directory`` is a folder name under Unsloth Studio's exports folder. ``push_to_hub`` uploads to ``repo_id`` and needs ``hf_token``. Leave ``load_in_4bit`` unset to let Unsloth Studio choose. Unsloth Studio exports one at a time, so this is refused while another export runs.

## Parameters

- checkpoint (required): [no description]
- format (required): [one of: "gguf", "merged", "lora", "base"]
- save_directory (required): [no description]
- quantization_method: [no description]
- push_to_hub: [no description]
- repo_id: [no description]
- hf_token: [no description]
- private: [no description]
- max_seq_length: [no description]
- load_in_4bit: [no description]
- imatrix: [no description]
