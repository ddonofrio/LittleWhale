/** Coding-pair roles, partner admission, and shared-workspace coordination. */
import { readFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type ContentBlock } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import { delegationDepthOf, SubagentError } from '@deepseek-ai/dsh-subagent'
import { PERSONA_PREFIX_SECTION } from '@deepseek-ai/dsh-system-prompt'
import {
  defineTool,
  ToolContextUnavailableError,
  type PostToolDecision,
  type ResolvedToolSet,
  type ToolDefinition,
} from '@deepseek-ai/dsh-tools'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'coding-pair-lead-reminder': {
      kind: 'coding-pair-lead-reminder'
      form: 'notice'
      summary: string
    }
  }
}

/** The sibling-name reservation enforces one partner across starts and restores. */
const CODER_NAME = 'coder'
const LEAD_PLANNING_TOOLS = new Set([
  'apply_patch', 'bash', 'edit', 'glob', 'grep', 'pwsh', 'read', 'read_image', 'write',
])
const LEAD_PLANNING_PREFIX = 'You are the planning lead. Use repository tools only to gather enough context to define and review the work. '

interface LeadPlanningReminder {
  readonly summary: string
  readonly text: string
}

type AssignmentReceipt = { kind: 'activation' | 'duplicate' | 'queued'; name: string }

interface Admission {
  key: string
  result: Promise<AssignmentReceipt>
}

interface CodingPair {
  canStart(agent: Agent): boolean
  tool: ToolDefinition
}

/** Build the session-local directory used for detailed coordination notes. */
function coordinationDirectory(root: Agent): string {
  return `.agents/pair/session-${encodeURIComponent(root.id)}`
}

/** Build one readable assignment without copying the lead's conversation or tool history. */
function assignmentContent(assignment: string, leadScope: string, directory: string): ContentBlock[] {
  return [{
    type: 'text',
    text: `Assignment:\n${assignment}\n\nLead scope:\n${leadScope}\n\nCoordination directory:\n${directory}`,
  }]
}

/**
 * Register both coding-pair roles and the single-partner delegation tool.
 * @param ctx - preset scope shared by the lead and its spawned partner.
 * @param provider - the fresh in-process provider configured for the partner.
 * @param maxDepth - the configured delegation depth, or the current Host setting when omitted.
 * @param maxTokens - optional output limit for the partner. Its model is inherited from the lead.
 * @returns the assignment tool and its availability to the lead.
 */
export function registerCodingPair(
  ctx: Context, provider: string, maxDepth?: number | 'provider-managed', maxTokens?: number,
): CodingPair {
  const projections = ctx.get('sessionProjections')
  if (!projections) throw new Error('tool-subagent: codingPair requires sessionProjections')
  const lead = readFileSync(new URL('../pair-of-coders/system/lead.md', import.meta.url), 'utf8').trimEnd()
  const coder = readFileSync(new URL('../pair-of-coders/system/coder.md', import.meta.url), 'utf8').trimEnd()
  ctx.systemPrompt.section({
    name: PERSONA_PREFIX_SECTION,
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
    text: ({ agent }) => agent !== undefined && delegationDepthOf(agent) > 0 ? coder : lead,
  })

  const childrenOf = (parent: Agent) => {
    const children = projections.snapshot(parent.session, ['subagentCatalog']).values.subagentCatalog
    if (!children) throw new SubagentError('The coding pair requires the child catalog.', 'SUBAGENT_CONTROL_PROJECTIONS_UNAVAILABLE')
    return children
  }
  const partnerOf = (parent: Agent) => childrenOf(parent).find(child => child.mode === 'continuable')
  const canStart = (agent: Agent) => delegationDepthOf(agent) === 0 && childrenOf(agent).length === 0
  const planningReminder = (parent: Agent, waitAvailable: boolean): LeadPlanningReminder => {
    const partner = partnerOf(parent)
    if (partner === undefined) {
      return {
        summary: 'Start coder',
        text: LEAD_PLANNING_PREFIX
          + 'Start coder with subagent and delegate the investigation or implementation. '
          + 'Do not continue doing the coder’s work yourself.',
      }
    }
    if (ctx.get('agents')?.get(partner.id)?.status === 'running') {
      return {
        summary: 'Wait for coder',
        text: LEAD_PLANNING_PREFIX
          + (waitAvailable
            ? 'Coder is running. Call wait_agent({ timeout_ms: 3600000 }) to wait for its completion notification. '
            : 'Coder is running. End your turn so its completion notification starts the next turn. ')
          + 'Do not poll or continue doing the coder’s work yourself.',
      }
    }
    return {
      summary: 'Assign coder',
      text: LEAD_PLANNING_PREFIX
        + 'Coder is inactive. Send the next investigation or implementation assignment with send_message. '
        + 'Do not continue doing the coder’s work yourself.',
    }
  }

  ctx.systemPrompt.context({
    name: 'coding-pair-coordination',
    order: ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
    text: ({ agent }) => {
      if (!agent) return ''
      const directory = coordinationDirectory(ctx.subagents.rootOf(agent))
      return `Coding-pair coordination directory: \`${directory}\`. Use separate files there for detailed findings and handoff notes, then send the exact path to your partner. Use send_message for brief updates. Do not overwrite your partner's file. The lead removes this session directory after integrating the notes and before the final response.`
    },
  })

  const reminded = new WeakSet<Session>()
  ctx.on('session/event', (session, event) => {
    if (event.type === 'step/end') reminded.delete(session)
  })
  ctx.on('tools/post-execute', async (exec, _result, next): Promise<PostToolDecision> => {
    const downstream = await next()
    if (exec.agent === undefined || exec.parent !== undefined || delegationDepthOf(exec.agent) > 0
      || !LEAD_PLANNING_TOOLS.has(exec.name) || reminded.has(exec.agent.session)) return downstream
    reminded.add(exec.agent.session)
    const guidance = planningReminder(
      exec.agent,
      ctx.tools.get('wait_agent', exec.agent, exec.toolSet) !== undefined,
    )
    const reminder = createUserMessage({
      content: [{ type: 'text', text: guidance.text }],
      source: { kind: 'coding-pair-lead-reminder', form: 'notice', summary: guidance.summary },
    })
    return { ...downstream, additionalContexts: [reminder, ...(downstream.additionalContexts ?? [])] }
  })

  ctx.on('subagent/authorize-start', (spec) => {
    if (delegationDepthOf(spec.parent) > 0 || spec.provider !== provider || spec.name !== CODER_NAME
      || spec.agentPreset !== undefined || spec.delivery !== 'parent') {
      return new SubagentError('Only the lead can start the coding partner with subagent.', 'UNAUTHORIZED')
    }
    if (childrenOf(spec.parent).length > 0) {
      return new SubagentError('Your coding partner already exists. Use send_message for the next assignment.', 'DUPLICATE_AGENT_NAME')
    }
  })

  const admissions = new WeakMap<Agent, Admission>()
  const deliveredAssignments = new WeakMap<ResolvedToolSet, WeakMap<Agent, Set<string>>>()
  const tool = defineTool({
    name: 'subagent',
    description: 'Start your only coding partner on the investigation or implementation and continue planning and reviewing while it runs.',
    parameters: {
      prompt: { type: 'string', required: true, description: 'Your partner’s complete task, files, requirements and completion check.' },
      lead_scope: { type: 'string', required: true, description: 'The planning, design or review work you will retain while the partner investigates or implements.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        kind: { type: 'string', required: true, enum: ['activation', 'duplicate', 'queued'] },
        name: { type: 'string', required: true },
      } },
      render: (args, value) => {
        const receipt = value.kind === 'queued'
          ? `Queued assignment for ${value.name}.`
          : value.kind === 'duplicate'
            ? `Ignored duplicate assignment for ${value.name}; the first call already delivered it.`
            : `Started coding partner ${value.name}.`
        return [{ type: 'text', text: `${receipt}\nContinue your work on: ${args.lead_scope}` }]
      },
      presentationMeta: (_args, value) => ({ kind: value.kind, name: value.name }),
    },
    async execute({ prompt: assignment, lead_scope }, exec): Promise<AssignmentReceipt> {
      const { agent: parent, signal, toolSet } = exec
      if (!parent) throw new ToolContextUnavailableError('subagent requires a calling agent')
      const accept = async (): Promise<AssignmentReceipt> => {
        const content = assignmentContent(assignment, lead_scope, coordinationDirectory(parent))
        const partner = partnerOf(parent)
        if (partner) {
          await ctx.subagents.sendMessage(parent, partner.id, content, { signal, delivery: 'queue' })
          return { kind: 'queued', name: CODER_NAME }
        }
        const started = await ctx.subagents.startActivation({
          parent, provider, signal, name: CODER_NAME, delivery: 'parent', label: assignment.replace(/[\r\n].*/s, ''),
          prompt: content, maxDepth: Math.min(ctx.subagents.resolveMaxDepth(maxDepth) ?? 1, 1),
          ...maxTokens === undefined ? {} : { agentOptions: { maxTokens } },
        })
        return { kind: 'activation', name: started.name }
      }
      const key = JSON.stringify([assignment, lead_scope])
      let delivered: Set<string> | undefined
      if (toolSet !== undefined) {
        let byAgent = deliveredAssignments.get(toolSet)
        if (byAgent === undefined) {
          byAgent = new WeakMap()
          deliveredAssignments.set(toolSet, byAgent)
        }
        delivered = byAgent.get(parent)
        if (delivered === undefined) {
          delivered = new Set()
          byAgent.set(parent, delivered)
        }
        if (delivered.has(key)) return { kind: 'duplicate', name: CODER_NAME }
      }
      const previous = admissions.get(parent)
      const result = previous?.key === key
        ? previous.result.then(
          receipt => ({ kind: 'duplicate' as const, name: receipt.name }),
          accept,
        )
        : previous ? previous.result.then(accept, accept) : accept()
      const admission = { key, result }
      admissions.set(parent, admission)
      try {
        const receipt = await result
        delivered?.add(key)
        return receipt
      } finally {
        if (admissions.get(parent) === admission) admissions.delete(parent)
      }
    },
  })
  return { canStart, tool }
}
