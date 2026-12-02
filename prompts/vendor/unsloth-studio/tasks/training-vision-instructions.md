---
name: Default instructions for vision training samples
source: studio/backend/utils/datasets/vlm_processing.py:82
kind: data
used: Used as the user instruction in every image (or video) training example when the dataset has no instruction column; Studio picks one from dataset and column names and sample text, else falls back to a generic one.
---

## OCR or transcription datasets

Transcribe all the text shown in this image.

## LaTeX or math datasets

Convert this image to LaTeX notation.

## Caption or description datasets

Provide a detailed description of this image.

## Medical or radiology datasets

Analyze this medical image and describe the key findings.

## Code datasets

Explain what this code visualization shows.

## Chart or graph datasets

Describe this chart or graph, including key data points and trends.

## Document datasets

Extract and transcribe the text from this document image.

## No match (generic image)

Describe this image in detail.

## Video datasets without an instruction

Describe this video.

## Notes

The task-specific instructions are at vlm_processing.py:82-132 and the generic one at vlm_processing.py:234 (also format_conversion.py:639). When none of the patterns match confidently, the helper-model instruction (dataset-vlm-instruction.md) is tried before the generic fallback. The video default is at format_conversion.py:1180.
