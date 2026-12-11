// The skills feature's Cordis plugin, mounted in each agent's preset. It does three things:
// - registers the skills catalog as a system-prompt section (in the skills slot, or after the tool guidance),
//   discovered anew each time the prompt is assembled, so a skill created or edited on disk shows at the next step;
// - on `agent/pre-step`, runs the slash command a user's message starts with: a control command (`/compact`,
//   `/plan`, `/goal`, `/permission`) runs the node command of that name and its message leaves the step, so it
//   enters no model history; a command file's text replaces the message (or runs in a subagent); a skill's
//   instructions join the turn; an unknown name stays a prompt;
// - on the same hook, loads the skills a user's message @mentions, each once per conversation within the mention
//   budget, asking first under the ask permission mode.
// Everything a model reads is a section or a user message of the step, so it is in the session log.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { registerSection } from "../system-prompt-assembly/sections.mjs";
import { isCompact } from "../tool-guidance/rules.mjs";
import { catalogBudget, catalogText } from "./catalog.mjs";
import {
  controlCommand, controlFailedText, controlResultText, CONTROL_COMMANDS, expandTemplate, parseCommandLine, parseTemplateFile, putShellOutputs,
  shellCommandsOf, subtaskFailedText, subtaskResultText,
} from "./commands.mjs";
import { discoverSkills } from "./discovery.mjs";
import { baseFolderFor, bodyOf, isInside, skillContentText } from "./loading.mjs";
import { deniedText, loadedBlock, mentionBudget, mentionedSkillNames, notLoadedText, planLoads } from "./mentions.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-skills";

/** The prompt registry, the bridge, and the model service (for the context window). */
export const inject = ["systemPrompt", "littlewhale", "llm"];

/** The session record of a command a user ran. */
export const RECORD = "plugin:littlewhale/skills";

/** The source of a skill a mention loaded, which marks it loaded in the conversation. */
export const MENTION_SOURCE = "littlewhale-skill-mention";

/** The section, after the tool guidance, the catalog takes under `tool-guidance` placement (slot `tools`). */
export const GUIDANCE_SECTION = { name: "littlewhale:skills-guidance", order: 960 };

/** How long a command file's shell command may run. Kilo Code's default command time-out. */
export const SHELL_TIMEOUT_MS = 30_000;

/** The text of a message's text blocks. */
const textOf = (message) => (message?.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx  the agent preset's context
 * @param {{ style: string, enabled: boolean, roots: string[], rule: string, environment: string, agentId: string,
 *   catalog: { listed: boolean, bytes: number | null, placement: string, smallBelowB: number, create: boolean }, scripts: boolean,
 *   mentions: { on: boolean, cap: number }, commands: { templates: boolean, dirs: string[], shell: boolean, skills: boolean } }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const discover = () => discoverSkills(config.roots ?? [], config.rule);
  const brand = config.style === "unsloth" ? "Unsloth" : "LittleWhale";
  const notice = (text) => ctx.littlewhale.emit("notice", { level: "info", text, feature: "skills" });

  if (config.enabled && config.catalog?.listed) {
    const text = (context) => {
      const route = context?.modelSelection ?? context?.agent?.model?.current?.();
      const small = isCompact(route?.model ?? "", config.catalog.smallBelowB);
      return catalogText({ style: config.style, skills: discover().skills, budget: catalogBudget(config.catalog.bytes, small), create: config.catalog.create, scripts: config.scripts });
    };
    if (config.catalog.placement === "tool-guidance") ctx.systemPrompt.section({ ...GUIDANCE_SECTION, text, interpolate: false });
    else registerSection(ctx, "skills", text);
  }

  /** A user message with new text, keeping its id and source, so the turn that claimed it still answers it. */
  const withText = (message, text) => ({ ...message, content: [{ type: "text", text }] });
  const contextMessage = (text, source) => createUserMessage({ content: [{ type: "text", text }], source });

  /** The first command file of a name in the command folders, or null. */
  function commandFile(commandName) {
    for (const dir of config.commands?.dirs ?? []) {
      const file = join(dir, `${commandName}.md`);
      if (existsSync(file)) return { file, dir };
    }
    return null;
  }

  /** The outputs of a command file's shell commands, run in the environment folder. Kilo Code joins stdout and stderr. */
  async function shellOutputs(commands) {
    const outputs = [];
    for (const command of commands) {
      outputs.push(
        await new Promise((done) => {
          execFile("sh", ["-c", command], { cwd: config.environment, timeout: SHELL_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
            done(`${stdout ?? ""}${stderr ?? ""}`.trim() || (error ? String(error.message) : ""));
          });
        }),
      );
    }
    return outputs;
  }

  /** A template's subtask, run by a subagent; its answer, or null with a notice when it could not run. */
  async function runSubtask(agent, commandName, template, prompt, signal) {
    const subagents = ctx.get("littlewhaleSubagents");
    if (!subagents) {
      notice(subtaskFailedText(commandName, "the subagents feature is not mounted"));
      return null;
    }
    try {
      const result = await subagents.launch({ caller: agent, agentId: template.agent ?? config.agentId, prompt, label: `/${commandName}`, background: false, signal });
      return subtaskResultText(commandName, result.taskId, result.text);
    } catch (error) {
      notice(subtaskFailedText(commandName, String(error?.message ?? error).replace(/[.\s]+$/, "")));
      return null;
    }
  }

  /**
   * What a user's command message becomes: `drop` (a control command ran), `replace` (a command file's text), `add`
   * (a skill's instructions after it), or null (not a command the engine knows: it stays a prompt).
   */
  async function runCommand(agent, message, signal) {
    const parsed = parseCommandLine(textOf(message));
    if (!parsed) return null;
    const session = String(agent.session.id);
    if (CONTROL_COMMANDS.includes(parsed.name)) {
      const control = controlCommand(parsed.name, parsed.input, session);
      const handler = ctx.littlewhale.commandOf?.(control.command);
      if (handler) {
        appendPluginRecord(agent.session, RECORD, { kind: "command", name: parsed.name, input: parsed.input });
        // Not awaited: /compact waits for the agent to be idle, which it is once this step, left empty, ends.
        Promise.resolve()
          .then(() => handler(control.params))
          .then((result) => notice(controlResultText(parsed.name, result)), (error) => notice(controlFailedText(parsed.name, String(error?.message ?? error))));
        return { kind: "drop" };
      }
    }
    if (config.commands?.templates) {
      const found = commandFile(parsed.name);
      if (found) {
        const template = parseTemplateFile(readFileSync(found.file, "utf8"));
        let text = expandTemplate(template.template, parsed.input);
        const commands = shellCommandsOf(text);
        // A command file inside the environment is the project's, which an agent may have written: its shell
        // commands are not run, as Kilo Code does not run an untrusted skill's.
        if (commands.length && config.commands.shell && !isInside(config.environment, found.dir)) text = putShellOutputs(text, await shellOutputs(commands));
        text = text.trim();
        appendPluginRecord(agent.session, RECORD, { kind: "command", name: parsed.name, input: parsed.input, file: found.file, subtask: template.subtask === true });
        if (template.subtask === true) {
          const answer = await runSubtask(agent, parsed.name, template, text, signal);
          if (answer !== null) return { kind: "replace", text: answer };
        }
        return { kind: "replace", text };
      }
    }
    if (config.enabled && config.commands?.skills) {
      const skill = discover().skills.find((item) => item.name === parsed.name);
      if (skill) {
        appendPluginRecord(agent.session, RECORD, { kind: "command", name: parsed.name, input: parsed.input, skill: skill.name });
        const text = skillContentText({ name: skill.name, base: baseFolderFor(skill, config.environment), body: bodyOf(skill.text) });
        return { kind: "add", message: contextMessage(text, { kind: "skill-invocation", name: skill.name, form: "instructions" }) };
      }
    }
    return null;
  }

  /** The context window of an agent's model, in tokens, or null. */
  async function windowOf(agent, signal) {
    const route = agent.model?.current?.();
    if (!route) return null;
    try {
      return (await ctx.llm.resolveModelInfo(route.provider, route.model, signal)).context?.contextWindow ?? null;
    } catch {
      return null;
    }
  }

  /** The messages that load the skills the user's messages mention. */
  async function mentionMessages(agent, userTexts, signal) {
    const names = [...new Set(userTexts.flatMap(mentionedSkillNames))];
    if (!names.length) return [];
    const known = new Map(discover().skills.map((skill) => [skill.name, skill.text]));
    if (!names.some((item) => known.has(item))) return [];
    const loaded = new Set();
    let used = 0;
    for (const message of agent.session.deriveMessages()) {
      if (message.role === "user" && message.source?.kind === MENTION_SOURCE && message.source.loaded) {
        loaded.add(message.source.name);
        used += message.source.bytes ?? 0;
      }
    }
    const budget = mentionBudget(config.mentions.cap, await windowOf(agent, signal));
    const asks = ctx.get("littlewhalePermissionModes")?.modeOf(agent) === "ask";
    const out = [];
    for (const item of planLoads({ names, known, loaded, used, budget })) {
      const source = (loaded_, bytes = 0) => ({ kind: MENTION_SOURCE, name: item.name, loaded: loaded_, bytes });
      if (item.error) {
        out.push(contextMessage(notLoadedText(item.name, item.error), source(false)));
        continue;
      }
      if (asks) {
        const approval = ctx.get("approval");
        const outcome = approval ? await approval.request({ agent, toolName: "skill", reason: `Load the skill @${item.name}.`, displayReason: { en: `Load the skill @${item.name}.` }, signal }) : "unavailable";
        if (outcome !== "allowed-once") {
          out.push(contextMessage(deniedText(item.name), source(false)));
          continue;
        }
      }
      out.push(contextMessage(loadedBlock({ name: item.name, text: item.text, brand, scripts: config.scripts }), source(true, Buffer.byteLength(item.text, "utf8"))));
    }
    return out;
  }

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind !== "enter") return decision;
    const { agent, signal } = payload;
    const messages = [];
    const added = [];
    const userTexts = [];
    for (const message of decision.messages) {
      if (message.source?.kind !== "user") {
        messages.push(message);
        continue;
      }
      const outcome = await runCommand(agent, message, signal);
      if (outcome?.kind === "drop") continue;
      if (outcome?.kind === "replace") {
        messages.push(withText(message, outcome.text));
        continue;
      }
      messages.push(message);
      if (outcome?.kind === "add") added.push(outcome.message);
      userTexts.push(textOf(message));
    }
    if (config.enabled && config.mentions?.on && userTexts.length) added.push(...(await mentionMessages(agent, userTexts, signal)));
    if (messages.length === decision.messages.length && !added.length && messages.every((message, index) => message === decision.messages[index])) return decision;
    return { ...decision, messages: [...messages, ...added] };
  });
}
