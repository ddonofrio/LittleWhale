# Mini Coder's prompts after its third trial

In its third long run on a real project (47 minutes, stopped, nothing delivered) Mini Coder was asked to correct how something that runs looks. It launched its checker at minute 18.7, after four scouts and two builders, and the checker first held a movement key 25 minutes later. The texts that let it happen were corrected, in the [prompts](../../prompts/littlewhale/agents/mini-coder/mini-coder.md), the agents' descriptions, and the [harness](../../harnesses/littlewhale/mini-coder/mini-coder.json):

- **Looking first.** The step sent the lead to a later step for its brief. Look now holds the brief, and Check uses it again. Two more additions were taken out the same day: a paragraph that named the lead's first launch, and a line that had Check compare with the picture kept before the change. They fixed the order of the work for the model, which the prompt must not do: how a job is to be gone about is the user's to say, in their own prompt.
- **One need per launch.** Build and Check had a brief to fill in and Find had none, so a question became a list of seven. Find has a brief with one question. The launch tool asked for "everything it needs to know"; the lead's own text for that parameter ([tool-texts](../../engine/features/tool-texts/README.md)) asks for the brief of one need.
- **Work an agent has no tools for.** The descriptions said what each agent answers, and the lead guessed the rest. They now say what each can and cannot do, and the lead says what it needs and leaves the commands to them. Mini Scout answers at once when a question takes a command.
- **Where commands write.** Only an agent with a shell was told of the sandbox, so the lead ordered a log in `/tmp`. [environment-context](../../engine/features/environment-context/README.md) now tells an agent that may launch others what their commands may write and, when it is the same for all, reach. This holds for every harness.
- **Using, not studying.** Mini Checker had `read`, and its prompt sent it to the source for the cause of a failure. It lost both: it reports what a person sees, and the builder finds the cause. It keeps `bash`, which starts servers and runs commands and tests. That can still print a source file, so there only the prompt holds it.
- **Pictures.** The checker says what is wrong in each picture before its next action, and the lead builds from those words.

Mini Checker's prompt and description say that it can keep a page's picture in a file. `browser_screenshot` gains that in a change of its own.

Left for later: a trial of these texts on the real model. The tests were changed and not run.
