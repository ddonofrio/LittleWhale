# Tests click a presented page as a person does

The chat test of a presented game ([`presented.e2e.mjs`](../../web/tests/e2e/presented.e2e.mjs)) read a click counter of 0 now and then, and so did [Mini Coder's](../../web/tests/e2e/mini-coder.e2e.mjs) once. The product lost nothing: the page around the frame got the press, at the button's exact place.

A presented page is sandboxed, so Chrome runs it in a process of its own and gives the first pointer events over it to the page around it until it has asked that process what is under the pointer. Playwright moves, presses, and releases at once, so the press was sometimes one of those events. It was not the window's opening movement: with every animation over and the frame still for three pictures the click was lost in 60 of 240 runs, and with a second and a half more of waiting in 19 of 120. With the pointer over the button first, until the page in the frame felt it there, none of 200 was lost.

[`clickInFrame`](../../web/tests/e2e/frame-click.mjs) does that, and every test that clicks in a presented page uses it, the [play probe](../../web/tests/e2e/play-probe.mjs) of the acceptance test included.
