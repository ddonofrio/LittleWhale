// The conversation-archive feature: what a compaction removes from an agent's conversation is archived in the
// knowledge index, so the agent can search it (knowledge_search, scope "conversation"), a recall of it is put before
// the newest message after a compaction, and the whole conversation can be read in a transcript file. The rules are
// rules.mjs; plugin.mjs archives, recalls, and writes the transcript, and provides `littlewhaleArchive`, which the
// compaction features' markers and the knowledge tools ask. It uses the knowledge index (tools/knowledge/service.mjs).
import { knowledgeRow, toolsRow } from "../../tools/knowledge/family.mjs";
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The preset row that gives an agent knowledge_search for its conversation alone. */
export const SEARCH_ROW = "littlewhale-conversation-search";

/** Whether an agent, whose definition does not list knowledge_search, is given it for its conversation. */
const givenSearch = (agent, own) => own.conversationArchive === "searchable" && !(agent.tools ?? []).includes("knowledge_search");

export default {
  id: "conversation-archive",
  title: "Conversation archive",
  summary: "What a compaction removes from a conversation stays searchable, is recalled when it matters, and is kept in a transcript.",
  options: [
    {
      id: "conversationArchive",
      kind: "select",
      perAgent: true,
      label: "Archive dropped turns",
      help: "Searchable: the turns a compaction removes are kept in an index the agent searches with knowledge_search (scope \"conversation\"), given to it from its first compaction on when it does not have the tool. Off: what a compaction removes is gone from the agent's reach.",
      choices: [
        { id: "off", label: "Off", help: "Dropped turns cannot be searched or recalled." },
        { id: "searchable", label: "Searchable", help: "Dropped turns are archived and can be searched by words, and by meaning with an embeddings service." },
      ],
      presets: { littlewhale: "searchable", deepseek: "off", kilo: "off", unsloth: "searchable" },
      from: { deepseek: "none: shadowed events stay in the session log, out of the model's reach", kilo: "none", unsloth: "RAG_CONVERSATION_ARCHIVE" },
    },
    {
      id: "autoRecall",
      kind: "toggle",
      perAgent: true,
      label: "Recall after a compaction",
      help: "After each compaction, up to four archived passages that match the newest message are put before it in a <recalled_conversation> block, within 2048 tokens. A message such as \"continue\" recalls with the user's last instruction instead.",
      when: { option: "conversationArchive", is: ["searchable"] },
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "none", kilo: "none", unsloth: "automatic inline recall (RAG_CONVERSATION_ARCHIVE_TOP_K, ..._RECALL_RESERVE_TOKENS)" },
    },
    {
      id: "transcriptFile",
      kind: "toggle",
      perAgent: true,
      label: "Transcript file",
      help: "After each compaction the agent's whole conversation, dropped turns included, is written to .littlewhale/transcript-<agent>.md in the environment, and the compaction's notes name it.",
      when: { option: "conversationArchive", is: ["searchable"] },
      advanced: true,
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "none", kilo: "none", unsloth: "compaction transcript (transcript-<thread>.md in the chat's sandbox)" },
    },
  ],
  behaviors: [
    { id: "tool-with-compaction", text: "An agent that does not list knowledge_search is offered it, for its conversation, in the request that follows its first compaction and in every later one, and in none before.", on: "scripted" },
    { id: "tool-within-step", text: "When the first compaction runs inside a step, after the provider refused the prompt, after a reply the window cut, or for a switch of model, the request that follows it offers the search too, and its calls run.", on: "scripted" },
    { id: "tool-after-restart", text: "A compacted conversation continued by a restarted node has the search from its first request, and finds the turns archived before.", on: "scripted" },
    { id: "nothing-removed-yet", text: "An agent that lists knowledge_search and searches its conversation before any compaction is told that the whole of it is still in the context.", on: "scripted" },
    { id: "finds-dropped-turn", text: "A search for an identifier said only in a dropped turn returns that turn as a <chunk … turn=\"N\"> block.", on: "scripted" },
    { id: "recall-block", text: "With autoRecall, the request after a compaction has the newest user message starting with a <recalled_conversation> block of at most 4 passages.", on: "scripted" },
    { id: "recall-shrinks", text: "With less room than four passages need, the recall takes 2 or 1, or none when even one does not fit.", on: "scripted" },
    { id: "thin-query-anchor", text: "A newest message such as \"continue\" recalls with the user's last instruction as the query.", on: "scripted" },
    { id: "thin-query-skipped", text: "A thin newest message with no earlier instruction recalls nothing.", on: "scripted" },
    { id: "recall-excludes-own", text: "Recalled passages never hold the system prompt or an earlier recall block.", on: "scripted" },
    { id: "transcript-file", text: "With transcriptFile, .littlewhale/transcript-<agent>.md exists after the first compaction and holds every message, the dropped ones included.", on: "scripted" },
    { id: "off-nothing", text: "With the archive off there is no conversation search, no recall block, and no transcript file.", on: "scripted" },
    { id: "markers-name-search", text: "With the archive searchable, a drop's notice and a checkpoint's block tell the agent to search the dropped turns with knowledge_search.", on: "scripted" },
    { id: "search-fits-room", text: "A conversation search returns no more passages than the room left in the context affords, and says so when there is none.", on: "scripted" },
  ],
  /**
   * The knowledge index and the archive at the root; for an agent that searches its archive without listing
   * knowledge_search, the tool for its conversation alone.
   * @param {{ definition: object, options: object, optionsFor: (agent: object) => object, paths: { environment: string, node: string } }} input
   */
  compile({ definition, options, optionsFor, paths }) {
    return {
      root: [knowledgeRow(definition, paths), { id: "littlewhale-conversation-archive", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }), folder: paths.environment } }],
      preset: (agent) => (givenSearch(agent, optionsFor(agent)) ? [toolsRow(["knowledge_search"], { scopes: ["conversation"], id: SEARCH_ROW })] : []),
      tools: (agent) => (givenSearch(agent, optionsFor(agent)) ? { knowledge_search: { from: "knowledge_search" } } : {}),
    };
  },
};
