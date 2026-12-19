# Match prefill service schedules before comparing local times

[Both reports](../../inference/tests/suite50k/matched.py) stopped comparing per-request prompt service time and rate when any repetition used a different overlap pattern or serial order. A serial second prompt had excluded its wait behind the first, while overlapping prompts had included work on their sibling. The raw timestamps remained available for diagnosis. Time to first token and pair prompt makespan kept the shared arrival clock and the existing noise and identity requirements.
