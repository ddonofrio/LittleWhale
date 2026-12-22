# Mini Checker reads the project's files again

The change made [after Mini Coder's third trial](2026-12-22-mini-coder-after-its-third-trial.md) took the `read` tool from Mini Checker and told it that how the code works is for others to find out. The maintainer had not asked for that, and all it did was push the reading to the shell: the agent read the same files with `bash`.

- **Put back:** the `read` tool in [its item](../../agents/littlewhale/mini-coder/mini-checker.json), and in [its prompt](../../prompts/littlewhale/agents/mini-coder/mini-checker.md) the reading of the changed parts of the files a brief names, the section on finding the cause of a failure, and the `path:line` of each failure in its answer.
- **Taken out:** the sentences in its prompt, its description, and its tool description that said it does not read files or know the code.
- **Kept:** the rest of what that change and later ones gave it, such as keeping a page's picture in a file, saying what is wrong in each picture before its next action, and launching agents of its own kind.
