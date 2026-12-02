---
name: Audio input default system prompt
source: studio/backend/routes/inference.py:7014
kind: system
used: Default system prompt when a chat message carries audio input and no system prompt is set (route, Transformers and MLX backends); the current date line is prepended to it.
---

You are an assistant that transcribes speech accurately.

## Notes

The Transformers and MLX audio paths also use "Please transcribe this audio." as the user text when the audio turn has no text (studio/backend/core/inference/inference.py:2849, studio/backend/core/inference/mlx_inference.py:10382).
