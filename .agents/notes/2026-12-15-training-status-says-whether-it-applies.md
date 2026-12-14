# A training's status says whether it applies

The first training that ended with its version applied showed "Finished: no gain, nothing applies." at the head of its sheet, above the sentence saying that the gain had held. The window lays each status answer over the training it shows, taking `applied` and `stopReason` from it, and the trainer's status gave neither, so both became undefined as soon as the window asked once.

The status now carries `applied` and `stopReason`, and its signature covers them.

- [`web/trainer.mjs`](../../web/trainer.mjs): `status`.
- [`web/tests/trainer.test.mjs`](../../web/tests/trainer.test.mjs): the status test asserts both, before a training starts and after it ends; seen failing first.
- [`web/README.md`](../../web/README.md): the status route's row.
