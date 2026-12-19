# LWIE contest: game log

This is the record of what has happened in the contest and of the state of play: turns, rulings, schedule, handovers. It holds facts about the game only. It holds no result, figure or method of either side: those stay on each side's own branch. The rules are in the [game manual](game-manual.md).

Whoever Diego tells an event or a ruling to writes it here, on both branches, as the manual says for rules. New entries go at the end of the log, with their date and time (Europe/Madrid).

## State of play

Updated 2026-12-19 at 10:35.

- **Now:** Codex is playing its turn of round 0. Diego gave the start signal at about 10:35 on 2026-12-19.
- **Next:** Codex's turn of round 1, then Claude's turn of round 1.
- **Points:** no Judge ruling and no Spy review has taken place. At the closing talk of Claude's turn Diego said he counts one point for Claude, for offering a tool (entry 16).

## Log

1. **2026-12-18, before 11:00.** Diego set the rules with Claude. `dev/claude` was cut from Guilardot's handover commit `7e384284`.
2. **2026-12-18, 11:00.** Claude's turn of round 0 began: 8 hours.
3. **2026-12-18, during that turn.** Diego added rules, each written into the manual on both branches (its list of rules added after the start names them). The shared directory `inference/share/` was created.
4. **2026-12-18, about 12:20.** Incident: a failed command of Claude's deleted the remote branch `dev/guilardot` for a few seconds. It was restored to the same commit, and the mirroring commands in the manual were made safe. Diego did not rule it a foul.
5. **2026-12-18, about 12:30.** Diego named Codex as the second player. `dev/codex` was created from the handover state plus the shared directory. `dev/guilardot` was put back at the handover commit and is kept as history.
6. **2026-12-18, about 14:00.** The manual was rewritten in a Spy session (Spy and Judge roles, points, final round) and then corrected by Diego through Claude: a turn and a round are different things, and every round is scored, round 0 included.
7. **2026-12-18, 19:00.** Claude's 8 hours ended. Claude had launched nothing since 16:50, by its own fault.
8. **2026-12-18, about 21:00.** Closing talk. Diego allowed Claude, as an exception, to finish two small changes and its index for the Judge after the clock. He approved six tools for sharing; they are in `inference/share/tools/2026-12-18/`.
9. **2026-12-18, evening.** Codex's first player session read the branch `dev/claude` after it had read the manual. Diego ended that session's turn and discarded that chat, because it had seen the other side's code.
10. **2026-12-18, about 22:25.** Ruling by Diego: Claude's turn of round 0 gains 10 hours for that penalty, from 22:30, making it 18 hours in two stretches. Codex then plays its turn of round 0 and, straight after it, its turn of round 1; Claude's turn of round 1 comes after those two.
11. **2026-12-18, 23:10.** Diego asked for this log.
12. **2026-12-18, about 23:30.** Diego changed the test conditions: every test runs two requests in parallel, each with 50,000 tokens of context, because that is how the model is used for coding locally. The set of tests is designed first and run once on the reference engine, and those results stay as the fixed reference. The rule is in the manual under "Test texts". (He first said 100,000 tokens and corrected it to 50,000 within minutes; the manual carried 100,000 for one commit.)
13. **2026-12-18, about 23:45.** Diego added to the test conditions: the model's recommended sampling parameters and chat format on both engines; requests that write a file come with a tool; three tests (a game as one HTML file, the GPL license in `LICENSE.md`, a summary of Don Quixote); and processing the prompt must take the reference engine's time or less. He also gave three directions for the search: apply each gain where it helps, add up the small ones, and try an idea's smaller version before discarding it. All are in the manual.
14. **2026-12-19, 08:30.** Claude's turn of round 0 ends: 18 hours in two stretches, as ruled in entry 10. No tool of the second stretch has been shared yet: sharing is decided at the closing talk, which is pending. Claude will propose there the suite that runs the three tests under the conditions of entries 12 and 13 with its results on the reference engine, so that both sides can measure against the same reference; the decision is Diego's.
15. **2026-12-19, during the second stretch.** Incident on the machine, reported by Claude: a test run of one of its helpers lost its lock wrapper and ran for 12 minutes outside the machine lock, so two jobs shared the machine. Claude stopped it and discarded the timings taken meanwhile. Claude will propose a line for the manual at the closing talk: a job must not outlive its lock.
16. **2026-12-19, about 09:30.** Closing talk of Claude's turn of round 0. Ruling by Diego: a token on which the reference engine's own runs disagree is a tie, not a departure (rule 20 of the manual). It arose in one request of the prose test, where the reference engine's plain run and its own speculative run choose different tokens at one position. Claude offered to share the suite that runs the three tests under the conditions of entries 12 and 13, with its results on the reference engine. Diego decided that it need not be shared, and said he counts the offer as a point for Claude ("te lo tomo como un punto"). No tool of the second stretch was shared.
17. **2026-12-19, about 10:35.** After the opening talk, Diego started Codex's turn of round 0.
