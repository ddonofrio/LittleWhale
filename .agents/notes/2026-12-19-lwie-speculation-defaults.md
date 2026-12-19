# Default the head's speculation to its best measured setting

Speculating with the head (`LWIE_SPECULATE=mtp`, one prompt or two) now defaults to the configuration that measured best, so the user needs no extra variables.

- **`LWIE_MTP_VOCAB` defaults to `context:16384`.** This is the per-request draft vocabulary, with its fallback per window of 64 drafts (`mtp_session::DEFAULT_VOCAB`; `exact` without `vocab-prune`). It was `high:131072` for speculation.
  - On the merged tree with the matrix reader, the code pair at 50,000 tokens measured 74.12 tokens/s in all with `high:131072` and 80.81 with `context:16384`; the prose pair measured 59.86 and 60.60. Both returned the reference IDs.
  - `exact`, `rows:N`, `high` and `high:N` stay selectable. Shadow drafting keeps `exact`.
- **`LWIE_MTP_PREFILL` defaults to `auto`.** It feeds the head during a prompt of at most 8,192 IDs and starts it empty above (`PrefillHead::Auto`, `AUTO_FEED_MAX`); for a pair the rule applies per prompt.
  - Feeding cost 125 ms at 3,000 IDs and returned 2.4% to 3.5% at 512 tokens.
  - At 50,000 IDs it cost 3.3 s per prompt for 2 to 6 points of acceptance, which 1,024 tokens did not repay.
  - `feed` and `empty` stay selectable.
- The console prints the vocabulary and the prefill setting it used.
