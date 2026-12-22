# Mini Coder

Mini Coder is a lightweight coding assistant for models that run on your own computer: an ordinary one will do. You say what you want in a chat, and it does the work. It is an icon on **User View**, the desktop LittleWhale opens on.

## The chat

Click **Mini Coder**. Its chat opens at once. Write what you want and press Enter; Shift+Enter starts a new line, and the clip attaches images and text files.

- While Mini Coder works, the chat shows what it is writing and how many of its subagents are at work. The screenshots and pictures its subagents look at show as [thumbnails](runs.md#what-agents-see) that a click opens. A message you send meanwhile waits its turn: **Steer** gives it to Mini Coder now, **Delete** drops it. The stop button, or Escape, interrupts the work. Nothing else does: Mini Coder has [no limit](agents.md#mini-coder) on how long it works or how many subagents it launches, so a long job can run all night. A single subagent that turns out to have too much, because its memory of the work has filled three times, is stopped, and Mini Coder launches its work again in smaller parts.
- Work that takes more than five minutes, or more than 20 tool calls, gets a plan. Then a line at the top of the chat shows its goal and how far it is, such as *3 of 9 done · 2 waiting for you*. Click the line to see every step, done and to do, its own and those of each subagent, and what waits for you; click again to fold it. It is the same plan as in the [run's journal](runs.md#the-plan), which also shows [what its planner thinks and does](runs.md#what-the-planner-does). A subagent has at most ten steps to do at a time: when its work turns out to have more, it does the first ten and the rest go to other subagents.
- What it finishes shows in the chat: a page or a game runs there at once, and links under it open or download the file and open its folder ([Runs](runs.md)).
- Its subagents can launch subagents of their own for a piece of their work, one at a time, and those launch nobody. One that only reads or only checks launches others like itself, so it changes none of your files through another. The run's [map](runs.md) and the plan show each under the agent that launched it.
- It asks you for nothing while it works, so that it can go on for hours with nobody there: no call waits for your approval. Its commands write only inside the chat's folder, which the operating system's sandbox enforces, and they may use the network, this computer's own addresses included, so that a script or a test of the project can reach the server the project runs.
- Inside that folder its agents use a shell as a coder does, and nobody is asked: they delete files and whole folders, so keep a project you point it at in git or copied elsewhere. On macOS they see and stop the processes the chat started and no other of yours, and they cannot open a window on your screen. What they install for everyone, such as `npm install -g` or `pip install`, goes in `.littlewhale/home` in the chat's folder. A command that needs administrator rights, such as `sudo`, is refused.
- Ask it to improve how something that already runs looks or behaves, and it can have it opened and used as you would. Say how you want it looked at, and when: your words go with the work.
- It looks things up on the web when it needs to, such as how a library is used or what an error means.
- You can leave it alone. It does not stop to ask: it decides what you left open, and what only you can settle is listed at the end of its answer, under **Waiting for you**, with what was not finished, if anything, under **Not finished**. An answer that comes too early, or that asks what it can decide itself, is sent back to work by its [planner](harnesses.md#smart), so in the chat you may read a "done" that is followed by more work: the last answer is the one that counts.
- When something it started is still running at the end, such as a long job, the answer says so under **Still running**. It goes on until it ends or you stop the chat; ask Mini Coder to see what it prints or to stop it.
- Closing the window stops nothing. Open Mini Coder again and you are back in the same chat.
- When its model stops answering for a while, such as a local server that restarts, it waits as long as it takes and goes on from where it was: its agents, their planners, and everything else that asks the model. A notice says that it is waiting, and another that the model is back.
- **New chat** starts over. It stops the chat in progress, and asks first when Mini Coder is still working. The files of the earlier chat stay where they are.

It can also try a project that needs a server of its own, such as a Vite application: its team starts the server in the chat's folder, opens the page, and works it, without asking you. The server runs until the chat stops (on Linux it stops with the command that started it, so there this does not work yet). Your other local pages, LittleWhale's included, stay closed to it.

Each chat works in one folder, the only one its agents may write in: a new one of its own, `~/.littlewhale/environments/<name>`, or [the one you choose](#the-folder). The commands they run can read that folder, the system's folders, and the tools on your `PATH` wherever they are installed, such as `node` and `npm`, and nothing else of your home ([Harnesses](harnesses.md#safety)). In a folder that is a git repository, their commits have you as the author and LittleWhale as the committer ([Runs](runs.md#launching-a-run)).

## The provider and the model

Under the message box are the provider and the model Mini Coder runs on. The chat asks only for what is missing, and you can write your message before you choose: it stays in the box.

1. With no provider yet, click **Connect a model provider**. For a model on your computer, open **Custom Provider** and give the address of its server, such as `http://localhost:1234/v1` for LM Studio or `http://localhost:11434/v1` for Ollama; it needs no key. For an online provider, open it and give its API key. Click **Connect**: LittleWhale checks the connection and, when it fails, says why in the same form.
2. Choose one of its models. When the provider has only one Mini Coder can use, it is chosen for you. A model the provider says cannot call tools is left out, since Mini Coder could not write a file with it.

The send button lights up as soon as both are in place. After that:

- pick another provider in the list, or click **+** to add one;
- click the model's name to choose another. A chat in progress goes on with the model it started with, and the next one uses the new one;
- the gear opens the model's [settings](providers-and-models.md#model-settings-sampling).

A provider that does not answer shows a gray dot, and the line under it says why, with **Edit connection** and **Check again**.

## The folder

Next to the model is the folder the chats work in. **New folder** gives each chat a new one of its own. To work on a project of yours, click it, walk to the project's folder, and click **Use this folder**: the button then shows the folder's name, and its full path when you point at it. Mini Coder can read and change what is in that folder.

- The folder stays chosen for every chat, also after you close LittleWhale, until you choose another or click **A new folder each chat**.
- A chat in progress goes on in the folder it started in, and the next one uses the new one; the line under the button says so.
- When the folder is no longer there, that line says it and offers **Choose another folder** and **Use a new folder each chat**. Your message stays in the box and nothing starts until you choose, so that no work lands in a folder you did not expect.

## In Advanced View

Mini Coder is made of the same things as everything else in LittleWhale. On **Advanced View** you find its provider in **Providers**; its workflow, harness, swarm, and agents in their views; the model as the workflow's **Model**; and each chat as a [run](runs.md), with its folder as its environment, its agents, its trace, and the files it wrote. What you change in one place shows in the other.
