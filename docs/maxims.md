# The maxims LittleWhale is built by

LittleWhale is built for small language models first: models a person runs on their own machine, with small context windows. What a small model does badly, such as dividing a problem, remembering, and holding much context at once, the system takes on, so that the model is given one small thing at a time. The limits of small models are moved out of the model and into the harness, the part where we control what the model has to do. Each maxim below is that idea made concrete.

Read this page before you design or change an agent, a team, a board, a prompt, or a tool's description. An agent doing other work does not need it: it follows the maxims because its prompt and its tools were made by them. Each section can be read alone, and each says what is published for its maxim, what speaks against it, and, where there is something, what is LittleWhale's own; the numbers in brackets lead to the [sources](#sources).

| Maxim | The rule | Open it when you are asking |
|---|---|---|
| 1. [Progressive disclosure](#progressive-disclosure) | A model first sees a short index and goes down only the branch it needs. Above all the others. | Where does this text, tool, or instruction go, and does the model need it now? |
| 2. [Focus](#focus) | An agent gets the minimum of context and of instructions, all of it for one task. | Is this agent doing one thing? Should it do this alone or hand it on? |
| 3. [Limits from construction](#limits-from-construction) | An agent is kept in its job by its role and its tools, not by one more instruction. | I want to stop an agent doing something: what do I change? |
| 4. [The mould of every lead](#the-mould-of-every-lead) | Whoever coordinates does not touch; whoever touches does one thing. | What may a lead do, and whom does it ask? |
| 5. [Order from rules](#order-from-rules) | Work moves by events; its order emerges from a few rules over what is ready. | What happens next on a board, and how do I make it happen? |
| 6. [The one who asked judges](#the-one-who-asked-judges) | Only a ticket's creator closes it, and neither side of a review has the last word. | Who approves, who cancels, and where does a question go? |
| 7. [The attention snapshot](#the-attention-snapshot) | An agent that asked is called again in the context it asked from, plus a note of what came back. | How does an agent pick up an answer that took others a long time? |
| 8. [Agent training](#agent-training) | An agent is unbridled until it is trained for the model it runs on. | My agent loops or fails on this model: what do I do? |

## Progressive disclosure

**The rule.** A model first sees a short index and goes down only the branch it needs. Everything can be reached; nothing has to be swallowed. This holds for everything a model meets: documentation, tools, prompts, and how agents are built. It is mandatory, and it comes before the other maxims, because it is how the [second](#focus) is reached without hiding anything from anyone.

- **Documentation** grows as a tree whose indexes are kept in good order, so that a reader who needs one thing reads that and nothing more. It is agentic documentation: written and organised for an agent, and usable by a person. Each entry of an index says when to read what it leads to, not only what it holds.
- **Tools and prompts:** what an agent does not need now is not in front of it now.

**Why.** Everything in a model's context competes for its attention, and small models lose the most as it fills: how many instructions a model follows falls steeply for small models [[1]](#s1) [[2]](#s2), though not for them alone. An index costs a few lines; the branch it leads to costs only when it is needed.

**Published.** The term comes from interface design: show the few most important options first, label the way to the rest clearly, and keep to two levels, because users get lost beyond them [[3]](#s3). Anthropic carried it to agents in Agent Skills, where only a skill's name and description are loaded until the skill is needed [[4]](#s4), and generalised it as just-in-time context, for a limited attention budget [[5]](#s5). The Thoughtworks Technology Radar places progressive context disclosure at Adopt and applies it to tools, agent instructions, and documentation together [[6]](#s6). Loading tool definitions on demand is documented and measured: Anthropic's documentation says tool selection degrades past 30 to 50 tools [[7]](#s7), and its post reports that deferred loading raised accuracy in internal evaluations on large models [[8]](#s8); retrieving only the relevant tool descriptions raised selection accuracy from 13.62% to 43.13% on qwen-max, a large hosted model, in RAG-MCP [[9]](#s9). NVIDIA's NemoClaw guide uses the term agentic documentation and gives each page a description of when to select it [[10]](#s10).

**Against, and its limits.** A second level of disclosure does not help. In the one direct measurement, one level held up better than raw documents as the material grew, but a second level below it never helped and sometimes hurt: a 27B model fell from 0.80 to 0.65 on one task and from 0.75 to 0.39 on another. Even one level's gain depended on the harness and could be near zero on a single book, was absent or negative on one task, and the samples are small [[11]](#s11). Nielsen's two levels [[3]](#s3) are the same limit counted from the first screen. Agents left to open help on demand often do not: in Vercel's Next.js 16 API evaluations a skill was never invoked in 56% of cases, while a compressed index always present in the instruction file passed every evaluation [[12]](#s12). Models judge poorly when to load a skill [[13]](#s13); skill gains fade toward the no-skill level when agents must find skills in a realistic pool [[14]](#s14); and on two classification tasks very small models often failed to select the right skill, while 30B to 80B models gained [[15]](#s15). Anthropic itself advises keeping the 3 to 5 most-used tools always loaded, and not deferring tools at all below about 10 [[7]](#s7). Exploring at run time is slower than loading up front and can miss key information without guidance [[5]](#s5). Context files and repository overviews did not raise task success in one study and added over 20% to cost [[16]](#s16). So in LittleWhale an index is short, goes one level down, is in front of the model where that matters, and each of its lines is decisive.

**How LittleWhale applies it.**

- The repository is documented as a tree of READMEs, each listing the folders under it with when to go there, and a folder's development instructions sit beside its README in a `DEVELOPMENT.md`: [How the repository is documented](../DEVELOPMENT.md#how-the-repository-is-documented). The instruction file `AGENTS.md` leads to this page with one line that says when to read it.
- An agent with skills is told one line per skill, and loads a skill with the `skill` tool when a task fits it ([skills](../engine/features/skills/README.md)). LittleWhale's tool guidance names only the tools the agent has ([tool guidance](../engine/features/tool-guidance/README.md)).
- We found published nowhere a README in every folder that lists the folders under it, a `DEVELOPMENT.md` always beside the README, or index entries, rather than page metadata, that say when to read them.

## Focus

**The rule.** An agent gets the minimum necessary of two things, context and instructions, and all of it (its prompt, its tools, everything it sees) serves one task, never more than one. A complex problem is not given whole to a small model: it is cut into pieces, each small enough for one agent to hold while staying focused. That is what divide and conquer means here. It does not go too far the other way: no seventeen agents for one HTML file. The craft is the balance between doing a thing alone and handing it to others.

**Why.** A model does well only what it is focused on, and everything that reaches it is part of what it must attend to: its prompt, the request, the task, what its tools return, what it has already thought. This holds for any model; small models are where its absence hurts most.

**The prism.** Every agent is reviewed one by one: its prompt, what it saw, what it had in front of it, what it thought, and where it drifted. Two questions: how much of what it should do is it doing, and how much more than that is it doing. The second is the hard one: asked for one thing, a model does more. Cutting that limit exactly is the work.

**Published.** Context engineering, context rot, and the attention budget name the first half: performance falls as input grows, and the aim is the smallest set of high-signal tokens [[5]](#s5) [[17]](#s17) [[18]](#s18) [[19]](#s19). On LongMemEval, focused prompts of about 300 tokens scored notably higher than full prompts of about 113,000 for every one of the 18 models Chroma tested [[17]](#s17). 12-Factor Agents recommends small, focused agents and owning the context window, without data [[20]](#s20). Orchestrator and workers, with sub-agents that return condensed results, is documented by Anthropic [[21]](#s21) [[22]](#s22). Research decomposes problems into sub-tasks for separate prompts [[23]](#s23) [[24]](#s24), and ADaPT splits a sub-task only when the executor could not do it [[25]](#s25). How many instructions a model follows falls steeply for small models: Llama-4-Scout fell from 100% at 10 keyword instructions to 27% at 100 [[1]](#s1), and Gemma2-2B followed all of 4 instructions 15% of the time [[2]](#s2). Doing more than asked is studied as overeager, out-of-scope actions, on large hosted models only: a framework that asks before continuing ran 0.2% to 4.5% against 5.4% to 27.7% for permissive ones, though base models within one framework differed by up to 15.9 points [[26]](#s26).

**Against, and its limits.** Dividing has costs. Cognition argues that sub-agents without shared context make conflicting decisions, and favours a single agent [[19]](#s19). Xu et al. show that splitting a long input loses when the pieces depend on each other or the step that joins them is weak [[27]](#s27). Anthropic's early research agents launched 50 sub-agents for simple questions until rules scaled the effort to the task [[22]](#s22). Instruction counts are not only a matter of size: a 72B open model also collapsed at 10 instructions [[2]](#s2).

**How LittleWhale applies it.**

- On a board, a collaborator has only the tools of its task and no board tool ([the teams](../boards/littlewhale/README.md#the-teams)).
- The message that starts a team's call has a ceiling in bytes, so that a small model's window keeps room for its work ([`board-messages.mjs`](../web/board-messages.mjs)).
- The prism is applied to a run's trace, which holds every model call of every agent ([Runs](runs.md)).
- The pattern as one whole for small models, and the prism with its two sides as a method of review, we found published nowhere.

## Limits from construction

**The rule.** An agent is kept inside its job by what it is and what it has: the definition of its role and the tools it is given. Not by one more instruction telling it to hold back. A prompt does not say "watch your context window": the system is built so that the agent cannot exceed it.

- An agent that cannot do something either invents it or skips it. So its work and its objective are explained well, as what the role is ("your data comes from your collaborators, and for each doubt there is one to ask"), never as a prohibition.
- **The office.** LittleWhale's teams copy an office: a product manager, an architect, a developer, a reviewer, QA. The person building a team, the person using it, and the model all know what each of those does, so the name of a role brings much of its prompt without spending instructions on it.

**Why.** An agent already carries many instructions: its prompt, the request, the task. Each one more lowers how well it follows the rest ([Focus](#focus)), and an instruction can be ignored where a missing tool cannot be used.

**Published.** Least privilege is the security form of this: OWASP's Excessive Agency asks for the fewest extensions, functions, and permissions, and for authorisation enforced outside the model [[28]](#s28). Anthropic asks for tools designed so that mistakes are hard, and for as much care in the agent-computer interface as in a human one [[21]](#s21). A tool allowlist per sub-agent, with one clear job and the minimum tools, is documented [[29]](#s29), and one terminal agent reports that giving sub-agents every tool caused role confusion [[30]](#s30). Fewer tools help, most of all small models: a quantized Llama 3.1 8B failed with 46 tools and succeeded with 19 [[31]](#s31). Scope stated as an instruction is brittle: removing one consent sentence raised overeager actions by 11.9 to 17.2 points [[26]](#s26), and a prompt allowing an agent to abstain made one model leave a needed fix undone 94% of the time [[32]](#s32). Company roles with written procedures are MetaGPT's design [[33]](#s33); ChatDev runs role agents through a phased chat chain [[34]](#s34). A role that fits the task often helped 2B to 14B models on reasoning benchmarks, by up to 44 points [[35]](#s35).

**Against, and its limits.** A role that does not fit the task hurts [[35]](#s35), and personas in system prompts did not improve accuracy on factual questions [[36]](#s36). No study we found tests whether a role's name conveys the duties of a job: that the name of an office role brings much of its prompt is LittleWhale's own bet.

**How LittleWhale applies it.**

- An agent's tools are part of its definition ([Agents](agents.md)), and the harness bounds a turn by construction: a step limit that brings the model to answer ([step limit](../engine/features/step-limit/README.md)) and caps on how often a tool may run ([tool call caps](../engine/features/tool-call-caps/README.md)).
- On a board, an action a team may not take is refused with a sentence that says why, and, where another action is open to it, which ([`board.js`](../web/public/board.js), `decide`). A team's harness turns off asking the person, which leaves the tool out, so a team asks on the ticket ([the teams' harness](../boards/littlewhale/README.md#the-teams-harness)).
- The teams are named as an office's roles: Viability, Architect, Developer, Peer reviewer, QA, Designer, Security, Technical writer, Merger, and Product manager ([Kanban boards](boards.md)).

## The mould of every lead

**The rule.** Whoever coordinates does not touch. A lead asks its collaborators for data, analyses that data, and produces its own deliverable, whatever that deliverable is: tickets, a requirements document, a verdict. Whoever touches does one thing, with the minimum. Every lead has its own team, because it needs one to work this way. The lead's judgement is whom to ask: asked about a matter for one collaborator, it asks that one and disturbs no other, which also keeps it from dividing too much.

**Why.** It is the [second](#focus) and [third](#limits-from-construction) maxims applied to the one who leads: the lead's context stays small because the reading and the building happen in its collaborators.

**Published.** Orchestrator and workers is a documented pattern [[21]](#s21); Anthropic's research lead plans, delegates, and synthesises over sub-agents [[22]](#s22). Mos'ka's orchestrator has only a tool to launch a sub-agent and one to wait for its report [[37]](#s37). Magentic-One's keeps ledgers of the task and its progress while other agents act, though the paper does not say it has no tools [[38]](#s38). Each of these has one coordinator at the top.

**Against, and its limits.** Cognition's warning holds here too: actions carry implicit decisions, and workers who do not share them build parts that do not fit [[19]](#s19). Mos'ka's delegating orchestrator did not help on every kind of task: it lost on execution tasks in transfer [[37]](#s37).

**How LittleWhale applies it.** Every lead of every team in the mould, rather than one orchestrator at the top, we found published nowhere.

## Order from rules

**The rule.** Work moves by events: a ticket arrives in a column, a team takes it, it finishes, and that wakes the next. There is no choreography in which something must happen at a set point. The order emerges from a few rules over what is ready, guided by one maxim: **finish before starting**. A rule is about the general thing, a ticket or its creator, never about a named role. A behaviour is derived from the maxim and written at the level of the maxim.

**Why.** A rule tied to a named role holds only on a board that has that role, and a board's teams are whatever its owner defines. A few general rules hold for any board, any team, and any order in which work arrives.

**Published.** Board-based coordination of agents is published: the Agent Board describes kanban for machines, where a post wakes an agent waiting on it [[39]](#s39), and in a blackboard system agents volunteer for the requests posted [[40]](#s40). Orchestration, a coordinator directing the flow, is contrasted with choreography, where each part reacts on its own [[41]](#s41). One practitioner reports, without measurements, a board that gives each agent one task at a time [[42]](#s42).

**Against, and its limits.** In the Agent Board's own measurements, from one live board and three small simulated pilots, a plain external watcher was cheaper than the board, and its keeper missed 3.6% of real wakes [[39]](#s39). AWS maps agent systems onto orchestration and does not discuss choreography for them [[41]](#s41). No controlled study we found compares the two for agents.

**How LittleWhale applies it.** A board's pump listens to the board's events and the runs' changes, and launches the first item of the rules' queue that it can make a place for ([`board-pump.mjs`](../web/board-pump.mjs)). The queue is a pure function of the board ([`board.js`](../web/public/board.js), `workFor`): a creator's review of its own ticket first, then merges and peer reviews, then tickets already in progress, then issues, then the rest, each in order of arrival. Order derived from priority rules over ready work, and office roles joined with a board, we found published nowhere.

## The one who asked judges

**The rule.** Only whoever created a ticket closes it. A question, like a result, goes to whoever created the ticket. Between the one who asks and the one who reviews, each side holds one key: to approve, the reviewer; to cancel, the one who asked. The one who asks cannot send its own request to be built on its own word, and the reviewer cannot block: it gives its opinion and its reasons, the other answers, and it reviews again. Both have to agree for the work to go on.

**Why.** The one who asked knows why it asked, so it is the one fit to judge the answer ([the attention snapshot](#the-attention-snapshot)). Two keys in two hands keep either side from deciding alone.

**Published.** We found published nowhere the rule that the one who asked judges the answer, stated as a design principle. A2A gives delegated work a vocabulary of return states (completed, rejected, input required), for the serving agent's task only [[43]](#s43). We found no published source for the rest of this maxim.

**Against, and its limits.** That the one who asked judges best is LittleWhale's design bet. Evidence on judges that carry earlier history points the other way: they drift toward it, and the authors recommend a fresh context per judgement [[44]](#s44); the rest of that evidence is under [the attention snapshot](#the-attention-snapshot). One practitioner's board gives the closing sign-off to a reviewer, enforced by the server [[42]](#s42). No study we found tests the two keys.

**How LittleWhale applies it.** On a board, a team that does not go on with a ticket asks its creator, with its questions and its opinion: the ticket goes to Feedback, and its creator answers each point and sends it back, or cancels it. With the person in the loop, a story a team created also waits in User review for the person to approve it or send it back ([Kanban boards](boards.md)).

## The attention snapshot

**The rule.** When an agent asks for something that others must answer, whoever they are and however long it takes, then once all of that has happened the agent is called again with the same context it had when it asked, plus a note that says what the new event is. For the agent it is as if it had just asked: it knows why it asked and what it had found, and the answer arrives while it is at its peak of attention. The name, attention snapshot, is LittleWhale's.

**Why.** The one who judges the answer is the one who asked, with the reasons it had. Nothing is investigated twice. Between asking and being answered the context lives outside any window, so nothing is spent while others work, and any number of agents can work on the answer for any length of time without the one who asked losing anything.

**Published.** The pieces exist apart. Interrupt and resume saves a graph's state when it asks and continues it with the answer [[45]](#s45); durable execution waits at no compute cost and matches an answer to its request by an id [[46]](#s46). Agent continuations save an agent's messages with its request and resume the asker itself [[47]](#s47). A saved session can be forked, leaving the original as it was for later branches [[48]](#s48) [[49]](#s49). One project keys a session by agent and ticket, but resumes the agent working the ticket, not its creator [[50]](#s50). Cognition argues that full traces beat summaries, because summaries lose implicit decisions [[19]](#s19).

**Against, and its limits.** Resuming a context can anchor a model on an early wrong belief: across the models tested, performance was on average 39% lower in multi-turn than in single-turn conversations, as models committed to early assumptions and did not recover [[51]](#s51). Models often miss errors framed as their own output, 64.5% of the time on average over 14 open non-reasoning models [[52]](#s52). A judge carrying earlier history drifts toward it, and its authors recommend a fresh context per judgement [[44]](#s44); a repeated review in the producing session added nothing over a fresh one, though in the revised study a fresh review was not significantly better than a single same-session review [[53]](#s53). Cognition, which favours full traces, argues against many agents working in parallel at all [[19]](#s19). The Claude Agent SDK documentation calls passing captured results into a fresh session often more robust, though it says so about moving sessions between hosts [[48]](#s48). Anthropic's answer to long tasks is fresh windows with summaries and notes [[5]](#s5). None of these measures this exact case, where the one who judges did not do the work. That the snapshot raises the quality of the judgement is LittleWhale's design bet, not a published result.

**How LittleWhale applies it.** On a board, the creator's conversation is saved with each ticket it created. When the ticket comes back to it, in Resolved or in Feedback, the board opens the team on a new branch of that conversation, leaving the saved one as it was for any later return ([session store](../engine/features/session-store/README.md)), and the call's first message says what came back since it was saved ([`board-pump.mjs`](../web/board-pump.mjs), [`board-messages.mjs`](../web/board-messages.mjs)). The pattern as a whole (the asker's context saved with its request, reopened as a copy on every return, and the asker as the judge) we found published nowhere.

## Agent training

**The rule.** An agent is unbridled until it is trained. Nothing reins in a harness or an agent by default, and on a board, where neither side has the last word, agents can fall into loops among themselves. Limits of that kind are not fixed beforehand by design, nor by one more rule on the board: they are found by training the agent for the model it runs on.

**What agent training is.** As a model is trained, an agent can be trained, without touching the model's weights: understand where the model goes wrong in the agent's job, and correct the agent, in a general way, until it works.

- What is trained is an agent in its place in a workflow, for one model. A training for one model is not valid for another; a workflow can hold trainings for several models, each of one of its agents.
- A capable model does the agent's job first, to give the reference. The model under training does the same job several times, and each result is judged. A capable model then reads the results and the traces, the model's reasoning included, adjusts the agent, and the trial runs again.
- Two objectives, in this order: results as near the reference as possible, and as few failures in the use of tools as possible.
- The one who adjusts may change whatever it judges necessary: the prompt, the tools, a tool's description, an option of the harness such as a limit, or the agent itself, split in two, as long as its place keeps its input and its output. Its changes are general: they name neither the case trained on nor its answer.
- A workflow used with a model it has not been trained for says so with a small mark, and offers the training from there.

**Why.** What makes a small model loop or fail in a job depends on the model and the job; it is found by running them, not foreseen.

**Published.** A stronger model rewriting a frozen model's prompts from scored results is well published: OPRO [[54]](#s54), TextGrad [[55]](#s55), and GEPA, which reads whole traces, reasoning and tool calls included [[56]](#s56). The same is done for a weak model's mistakes [[57]](#s57), for tools and their descriptions, aiming at tool-call errors [[58]](#s58) [[59]](#s59), for skill files [[60]](#s60), and for whole agents and workflows [[61]](#s61) [[62]](#s62). Training without changing weights is already said: AgentOptimizer treats an agent's functions as learnable parameters [[63]](#s63), and SkillOpt calls a skill file a trainable parameter [[60]](#s60). A prompt moved to another model loses: on HumanEval, one optimised for GPT-5 scored 68.70% on Llama-3.1-70B, against 79.47% for Llama's own [[64]](#s64).

**Against, and its limits.** A judge that is a model is noisy: identical repeats flipped verdicts 13.6% of the time, and about 11 trials, 15 on high-variance questions, were needed for a majority to match a 50-trial verdict with 95% probability, with two judges from one provider [[65]](#s65). Optimisers write answers into the prompt: nearly half of one winning prompt was a memorised answer key [[66]](#s66). A prompt tuned for one model sometimes does carry over: prompts optimised with Qwen3 8B improved GPT-4.1 Mini by 9% in aggregate over six benchmarks [[56]](#s56), and the authors of ADAS report that designs found by a meta agent transferred across models [[61]](#s61). A skill file trained in one harness did as well in another [[60]](#s60), and the loss when a prompt moves between models can be bridged by a learned mapping [[64]](#s64). Small models can also improve their own pipelines without a stronger teacher: with frozen 4B to 14B models, PACE was best on all twelve combinations it tested, by up to 9.2% [[67]](#s67). The evidence supports training for each model because transfer is uneven, not because it never happens.

**How LittleWhale applies it.**

- [Agent training](agent-training.md) trains one agent in its place in one workflow for one model: a reference model runs each problem twice, so the noise is measured before anything changes; a judge model classes each run against the matters of the reference's work, and the trainer computes the number; an adjuster model edits a version of the agent, one lever per file, and writes down what it wanted that no file could make ([`trainer.mjs`](../web/trainer.mjs), [`training-measure.mjs`](../web/training-measure.mjs), [`training-version.mjs`](../web/training-version.mjs)).
- Problems kept aside never reach the adjuster and decide which version is kept; every change is checked for the problems' words before it is measured ([`training-guard.mjs`](../web/training-guard.mjs)); a win is measured again before it is kept, and a closing measure on fresh runs decides whether the training applies.
- A training is kept by workflow, agent, and model, and applied in memory when a run's node opens, only for that model and only while the agent's place is as it was measured ([`trained-versions.mjs`](../web/trained-versions.mjs)). A workflow about to run on a model it has no training for shows a yellow dumbbell that blocks nothing and offers the training.

**LittleWhale's own.** We found published nowhere the capable model's own runs of the same agent as the reference, failures with tools as an objective beside that reference, splitting an agent while its place keeps its input and output, the written rule against naming the case, keeping a training by workflow, agent, and model, or the term agent training in this sense.

## Sources

Preprints, workshop papers, and vendor posts are named as such.

1. <a id="s1"></a>Jaroslawicz, Whiting, Shah, Maamari, 2025. *How Many Instructions Can LLMs Follow at Once?* Preprint. <https://arxiv.org/abs/2507.11538>
2. <a id="s2"></a>Harada, Yamazaki, Taniguchi, Marrese-Taylor, Kojima, Iwasawa, Matsuo, 2025. *When Instructions Multiply: Measuring and Estimating LLM Capabilities of Multiple Instructions Following*. Findings of EMNLP 2025. <https://aclanthology.org/2025.findings-emnlp.896/>
3. <a id="s3"></a>Jakob Nielsen, Nielsen Norman Group, 2006. *Progressive Disclosure*. Article. <https://www.nngroup.com/articles/progressive-disclosure/>
4. <a id="s4"></a>Anthropic (Barry Zhang, Keith Lazuka, Mahesh Murag), 2025. *Equipping agents for the real world with Agent Skills*. Vendor post. <https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills>
5. <a id="s5"></a>Anthropic Applied AI team (Prithvi Rajasekaran, Ethan Dixon, Carly Ryan, Jeremy Hadfield), 2025. *Effective context engineering for AI agents*. Vendor post. <https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents>
6. <a id="s6"></a>Thoughtworks Technology Radar, 2026. *Progressive context disclosure*. Industry radar entry. <https://www.thoughtworks.com/en-au/radar/techniques/progressive-context-disclosure>
7. <a id="s7"></a>Anthropic, 2025. *Tool search tool* (Claude API documentation). Documentation. <https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool>
8. <a id="s8"></a>Anthropic (Bin Wu), 2025. *Introducing advanced tool use on the Claude Developer Platform*. Vendor post; internal evaluations on large models. <https://www.anthropic.com/engineering/advanced-tool-use>
9. <a id="s9"></a>Tiantian Gan, Qiyao Sun, 2025. *RAG-MCP: Mitigating Prompt Bloat in LLM Tool Selection via Retrieval-Augmented Generation*. Preprint. <https://arxiv.org/abs/2505.03275>
10. <a id="s10"></a>NVIDIA, undated. *Engineer agentic documentation* (NemoClaw user guide). Documentation. <https://docs.nvidia.com/nemoclaw/user-guide/hermes/resources/engineer-agentic-documentation>
11. <a id="s11"></a>Yifeng He, Yinzhe Zhao, Jicheng Wang, Hao Chen, 2026. *Is Progressive Disclosure All You Need for Long-Context Agents?* Preprint. <https://arxiv.org/abs/2607.17598>
12. <a id="s12"></a>Vercel (Jude Gao), 2026. *AGENTS.md outperforms skills in our agent evals*. Vendor post. <https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals>
13. <a id="s13"></a>Weihang Su, Jianming Long, Qingyao Ai, et al., 2026. *Skill Retrieval Augmentation for Agentic AI*. Preprint. <https://arxiv.org/abs/2604.24594>
14. <a id="s14"></a>Yujian Liu, Jiabao Ji, Li An, Tommi Jaakkola, Yang Zhang, Shiyu Chang, 2026. *How Well Do Agentic Skills Work in the Wild: Benchmarking LLM Skill Usage in Realistic Settings*. Preprint. <https://arxiv.org/abs/2604.04323>
15. <a id="s15"></a>Yangjie Xu, Lujun Li, Lama Sleem, et al., 2026. *Agent Skill Framework: Perspectives on the Potential of Small to Medium Language Models in Industrial Environments*. Preprint. <https://arxiv.org/abs/2602.16653>
16. <a id="s16"></a>Thibaud Gloaguen, Niels Mündler-Sasahara, Mark Niklas Müller, Veselin Raychev, Martin Vechev, 2026. *Evaluating AGENTS.md: Are Repository-Level Context Files Helpful for Coding Agents?* Preprint. <https://arxiv.org/abs/2602.11988>
17. <a id="s17"></a>Chroma (Kelly Hong, Anton Troynikov, Jeff Huber), 2025. *Context Rot: How Increasing Input Tokens Impacts LLM Performance*. Technical report. <https://www.trychroma.com/research/context-rot>
18. <a id="s18"></a>LangChain, 2025. *Context Engineering for Agents*. Vendor post. <https://www.langchain.com/blog/context-engineering-for-agents>
19. <a id="s19"></a>Cognition (Walden Yan), 2025. *Don't Build Multi-Agents*. Vendor post. <https://cognition.com/blog/dont-build-multi-agents>
20. <a id="s20"></a>HumanLayer, undated. *12-Factor Agents*, factors 3 and 10. Guide. <https://github.com/humanlayer/12-factor-agents/blob/main/content/factor-03-own-your-context-window.md>, <https://github.com/humanlayer/12-factor-agents/blob/main/content/factor-10-small-focused-agents.md>
21. <a id="s21"></a>Anthropic (Erik S., Barry Zhang), 2024. *Building effective agents*. Vendor post. <https://www.anthropic.com/engineering/building-effective-agents>
22. <a id="s22"></a>Anthropic (Jeremy Hadfield, Barry Zhang, Kenneth Lien, Florian Scholz, Jeremy Fox, Daniel Ford), 2025. *How we built our multi-agent research system*. Vendor post. <https://www.anthropic.com/engineering/multi-agent-research-system>
23. <a id="s23"></a>Tushar Khot, Harsh Trivedi, Matthew Finlayson, Yao Fu, Kyle Richardson, Peter Clark, Ashish Sabharwal, 2023. *Decomposed Prompting: A Modular Approach for Solving Complex Tasks*. ICLR 2023. <https://arxiv.org/abs/2210.02406>
24. <a id="s24"></a>Denny Zhou, Nathanael Schärli, Le Hou, Jason Wei, et al., 2023. *Least-to-Most Prompting Enables Complex Reasoning in Large Language Models*. ICLR 2023. <https://arxiv.org/abs/2205.10625>
25. <a id="s25"></a>Archiki Prasad, Alexander Koller, Mareike Hartmann, Peter Clark, Ashish Sabharwal, Mohit Bansal, Tushar Khot, 2024. *ADaPT: As-Needed Decomposition and Planning with Language Models*. Findings of NAACL 2024. <https://arxiv.org/abs/2311.05772>
26. <a id="s26"></a>Yubin Qu, Ying Zhang, Yanjun Zhang, Gelei Deng, Yuekang Li, Leo Yu Zhang, Yi Liu, 2026. *Overeager Coding Agents: Measuring Out-of-Scope Actions on Benign Tasks*. Preprint. <https://arxiv.org/abs/2605.18583>
27. <a id="s27"></a>Zhen Xu, Shang Zhu, Jue Wang, Junlin Wang, Ben Athiwaratkun, Chi Wang, James Zou, Ce Zhang, 2025. *When Does Divide and Conquer Work for Long Context LLM? A Noise Decomposition Framework*. ICLR 2026. <https://arxiv.org/abs/2506.16411>
28. <a id="s28"></a>OWASP GenAI Security Project, 2025. *LLM06:2025 Excessive Agency*. Guide. <https://genai.owasp.org/llmrisk/llm062025-excessive-agency/>
29. <a id="s29"></a>Anthropic, undated. *Subagents* (Claude Code documentation). Documentation. <https://code.claude.com/docs/en/sub-agents>
30. <a id="s30"></a>Nghi D. Q. Bui, 2026. *Building Effective AI Coding Agents for the Terminal: Scaffolding, Harness, Context Engineering, and Lessons Learned*. Preprint. <https://arxiv.org/abs/2603.05344>
31. <a id="s31"></a>Varatheepan Paramanayakam, Andreas Karatzas, Iraklis Anagnostopoulos, Dimitrios Stamoulis, 2024. *Less is More: Optimizing Function Calling for LLM Execution on Edge Devices*. DATE 2025. <https://arxiv.org/abs/2411.15399>
32. <a id="s32"></a>Niels Mündler, Thibaud Gloaguen, Mark Niklas Müller, Veselin Raychev, Martin Vechev (ETH SRI Lab), 2026. *Coding Agents Are "Fixing" Correct Code*. Lab blog post. <https://eth-sri.github.io/blog/fixedcode>
33. <a id="s33"></a>Hong, Zhuge, Chen, Zheng, Cheng, et al., 2024. *MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework*. ICLR 2024. <https://arxiv.org/html/2308.00352v7>
34. <a id="s34"></a>Qian, Liu, Liu, Chen, Dang, et al., 2024. *ChatDev: Communicative Agents for Software Development*. ACL 2024. <https://arxiv.org/abs/2307.07924>
35. <a id="s35"></a>Khan, Nguyen, Xia, Suntichaikul, Gursesli, Fernandez Galeote, Hamari, Thawonmas, 2026. *A Large-Scale Evaluation of Role-Enhanced Zero-Shot Chain-of-Thought Prompting*. Preprint. <https://arxiv.org/abs/2610.29073>
36. <a id="s36"></a>Zheng, Pei, Logeswaran, Lee, Jurgens, 2024. *When "A Helpful Assistant" Is Not Really Helpful: Personas in System Prompts Do Not Improve Performances of Large Language Models*. Findings of EMNLP 2024. <https://arxiv.org/abs/2311.10054>
37. <a id="s37"></a>Sukhorukov, Matrosov, Galichin, Oseledets, Goncharov, 2026. *Mos'ka: A Simple and Small Agent That Orchestrates Small and Not-So-Small Agents*. NeurIPS 2026 workshop poster. <https://neurips.cc/virtual/2026/169875>
38. <a id="s38"></a>Fourney, Bansal, Mozannar, Tan, et al. (Microsoft Research), 2024. *Magentic-One: A Generalist Multi-Agent System for Solving Complex Tasks*. Preprint. <https://arxiv.org/html/2411.04468>
39. <a id="s39"></a>Tyler Hunt, Donald Nguyen, Gurbinder Gill, 2026. *The Agent Board: Kanban for Machines*. Preprint. <https://arxiv.org/abs/2611.04100>
40. <a id="s40"></a>Salemi, Parmar, Goyal, Song, Yoon, Zamani, Pfister, Palangi, 2025. *LLM-Based Multi-Agent Blackboard System for Information Discovery in Data Science*. Preprint. <https://arxiv.org/abs/2510.01285>
41. <a id="s41"></a>AWS Prescriptive Guidance, undated. *Saga orchestration patterns* (Agentic AI patterns). Documentation. <https://docs.aws.amazon.com/prescriptive-guidance/latest/agentic-ai-patterns/saga-orchestration-patterns.html>
42. <a id="s42"></a>Kai (dev.to/seakai), undated. *Why our task board isn't Jira (and why that matters for AI agents)*. Practitioner blog post. <https://dev.to/seakai/why-our-task-board-isnt-jira-and-why-that-matters-for-ai-agents-2lc5>
43. <a id="s43"></a>A2A Project, 2025. *Life of a Task* (Agent2Agent protocol). Specification. <https://a2a-protocol.org/dev/topics/life-of-a-task>
44. <a id="s44"></a>Sid-Ali Temkit, 2026. *AMEL: Accumulated Message Effects on LLM Judgments*. Preprint. <https://arxiv.org/abs/2605.22714>
45. <a id="s45"></a>LangChain, 2025. *Interrupts* (LangGraph documentation). Documentation. <https://docs.langchain.com/oss/python/langgraph/interrupts>
46. <a id="s46"></a>Temporal Technologies, 2025. *Human-in-the-loop AI agent* (AI cookbook). Documentation. <https://docs.temporal.io/ai/cookbook/human-in-the-loop-python>
47. <a id="s47"></a>Greg Benson, 2025. *Breaking the Chain: Agent Continuations for Resumable AI Workflows*. Talk, AI Engineer World's Fair. <https://ai.engineer/talks/ZB7l4uxW3Yo-breaking-chain-agent-continuations-resumable-ai>
48. <a id="s48"></a>Anthropic, 2025. *Work with sessions* (Claude Agent SDK documentation). Documentation. <https://code.claude.com/docs/en/agent-sdk/sessions>
49. <a id="s49"></a>LangChain, 2025. *Use time travel* (LangGraph documentation). Documentation. <https://docs.langchain.com/oss/python/langgraph/use-time-travel>
50. <a id="s50"></a>Ekioo, undated. *Anatomy of a ticket that runs itself*. Practitioner blog post. <https://dev.to/ekioo/anatomy-of-a-ticket-that-runs-itself-k0j>
51. <a id="s51"></a>Laban, Hayashi, Zhou, Neville, 2025. *LLMs Get Lost In Multi-Turn Conversation*. Preprint. <https://arxiv.org/abs/2505.06120>
52. <a id="s52"></a>Ken Tsui, 2025. *Self-Correction Bench: Uncovering and Addressing the Self-Correction Blind Spot in LLMs*. COLM 2026. <https://arxiv.org/abs/2507.02778>
53. <a id="s53"></a>Tae-Eun Song, 2026. *Cross-Context Review*. Preprint. <https://arxiv.org/abs/2603.12123>
54. <a id="s54"></a>Chengrun Yang, Xuezhi Wang, Yifeng Lu, Hanxiao Liu, Quoc V. Le, Denny Zhou, Xinyun Chen, 2024. *Large Language Models as Optimizers*. ICLR 2024. <https://arxiv.org/abs/2309.03409>
55. <a id="s55"></a>Mert Yuksekgonul, Federico Bianchi, Joseph Boen, Sheng Liu, Zhi Huang, Carlos Guestrin, James Zou, 2024. *TextGrad: Automatic "Differentiation" via Text*. Preprint. <https://arxiv.org/abs/2406.07496>
56. <a id="s56"></a>Lakshya A Agrawal, Omar Khattab, Matei Zaharia, Christopher Potts, Dan Klein, et al., 2025. *GEPA: Reflective Prompt Evolution Can Outperform Reinforcement Learning*. ICLR 2026. <https://arxiv.org/html/2507.19457v2>
57. <a id="s57"></a>Emmanuel Aboah Boateng, Cassiano O. Becker, et al., 2025. *Concept Distillation from Strong to Weak Models via Hypotheses-to-Theories Prompting*. NAACL 2025. <https://arxiv.org/abs/2408.09365>
58. <a id="s58"></a>Maya Ravichandran, Pragya Tripathi, Dharamendra Kumar, Adith Swaminathan, Nathan Kallus, 2026. *AT-AT: Automatic Tool Optimization from Agent Traces*. NeurIPS 2026 workshop paper. <https://neurips.cc/virtual/2026/170488>
59. <a id="s59"></a>Sandip Ghoshal, Anshul Mittal, et al., 2026. *JTPRO: A Joint Tool-Prompt Reflective Optimization Framework for Language Agents*. Preprint. <https://arxiv.org/abs/2604.19821>
60. <a id="s60"></a>Microsoft Research (Yifan Yang, Xuemei Gao, Qi Dai, Bei Liu, Kai Qiu, Dongdong Chen, Chong Luo), 2026. *SkillOpt: Agent skills as trainable parameters*. Vendor post. <https://www.microsoft.com/en-us/research/blog/skillopt-agent-skills-as-trainable-parameters/>
61. <a id="s61"></a>Shengran Hu, Cong Lu, Jeff Clune, 2024. *Automated Design of Agentic Systems*. Preprint. <https://arxiv.org/abs/2408.08435>
62. <a id="s62"></a>Jiayi Zhang et al., 2024. *AFlow: Automating Agentic Workflow Generation*. Preprint. <https://arxiv.org/abs/2410.10762>
63. <a id="s63"></a>Shaokun Zhang, Jieyu Zhang, Jiale Liu, Linxin Song, Chi Wang, Ranjay Krishna, Qingyun Wu, 2024. *Offline Training of Language Model Agents with Functions as Learnable Weights*. Preprint. <https://arxiv.org/abs/2402.11359>
64. <a id="s64"></a>Yaxuan Wang, Quan Liu, Zhenting Wang, Zichao Li, Wei Wei, Yang Liu, Yujia Bao, 2025. *PromptBridge: Cross-Model Prompt Transfer for Large Language Models*. Preprint. <https://arxiv.org/html/2512.01420v1>
65. <a id="s65"></a>Abel Yagubyan, 2026. *The Coin Flip Judge? Reliability and Bias in LLM-as-a-Judge Evaluation*. Preprint. <https://arxiv.org/abs/2606.13685>
66. <a id="s66"></a>Elias Lumer, Sahil Sen, Vamse Kumar Subbiah, Kevin Paul, 2026. *Reflective Prompt Optimization of a Deep-Research Agent: A Topic-Disjoint, Multi-Seed Protocol for Measuring Transferable Gains and Prompt-Level Overfitting*. Preprint. <https://arxiv.org/abs/2610.12601>
67. <a id="s67"></a>Chen Ling, Pei Chen, Albert Guan, Jiaming Qu, Shayan Ali Akbar, Madhu Gopinathan, Erwin Cornejo, 2026. *PACE: Two-Timescale Self-Evolution for Small Language Model Agents*. Preprint. <https://arxiv.org/abs/2605.23019>
