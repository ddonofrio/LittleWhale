import { ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline'
import { defineContentToolFixture, executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { mountWorkingDirectoryFixture } from '../../subagent/tests/working-directory-fixture.ts'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId, ReasoningEffortId } from '@deepseek-ai/dsh-llm/types'
import { TOOL_ABORTED_BEFORE_DISPATCH, type ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import type { SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import * as SubagentSpawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { loadStoredSession } from '../../subagent/tests/persistence-helpers.ts'
import * as mock from './scripted-provider.ts'
import type { Config as toolConfig } from '../src/index.ts'
import * as tool from '../src/index.ts'
import SubagentModelSelectionConfig from '../src/model-selection-settings.ts'
import { Session, type SessionId } from '@deepseek-ai/dsh-session'
import {
  callSubagent,
  disposeSetupProvider,
  ownContext,
  modelSelectionSetupAgent,
  setup,
  testToolSignal,
  text,
} from './harness.ts'

/** Create a package-test context with the tool's required projection seam. */
async function projectedContext(): Promise<Context> {
  const ctx = ownContext(new Context())
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  return ctx
}

/** Read the model-visible delegation paragraphs, excluding empty sections. */
async function delegationGuidance(ctx: Context, agent?: Agent): Promise<string[]> {
  const assembly = await ctx.systemPrompt.assemble(agent === undefined ? undefined : assembleContextFor(agent))
  return assembly.sections.map(section => section.text).filter(text => text.startsWith('Start independent delegations'))
}

/**
 * Drives the REAL plugin body: mounts `dsh-tool-subagent` on a real
 * `ToolRuntime` + `SubagentRuntime`, with a package-local scripted child
 * boundary, and invokes the registered `subagent` tool through
 * `ctx.tools.execute`. Everything downstream of the child boundary is the
 * shipping code path.
 */

describe('dsh-tool-subagent', () => {

  it('requires an inherited pair preset, the projection service and a continuable provider', async () => {
    await expect(setup({ provider: 'mock', codingPair: true, toolName: 'renamed' })).rejects.toThrow('subagent tool name')
    expect(() => tool.apply(ownContext(new Context()), { provider: 'mock', codingPair: true }))
      .toThrow('requires sessionProjections')
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    await mock.mountScriptedProvider(ctx, { name: 'mock' })
    await expect(ctx.plugin(tool, { provider: 'mock', codingPair: true })).rejects.toThrow('requires a fresh continuable provider')
  })

  it('rejects configured child agent options at mount when the provider cannot apply them', async () => {
    await expect(setup(
      { provider: 'mock', maxDepth: 'provider-managed', agentOptions: { model: 'configured-model' } },
      { capabilities: { agentOptions: false } },
    )).rejects.toThrow('does not support child agentOptions')
  })

  it('starts a managed subagent and returns its name without collecting its output', async () => {
    const ctx = await setup({ provider: 'mock' }, { reply: 'child says hi' })
    const result = await callSubagent(ctx, {
      description: 'do a thing',
      prompt: 'go research X',
    })
    expect(result.isError).toBe(false)
    if (result.isError) throw new Error('expected subagent success')
    expect(result.value).toHaveProperty('kind', 'activation')
    expect(result.value).toEqual({ kind: 'activation', name: 'agent-1' })
    expect(result.meta).toEqual(result.value)
    expect(text(result)).toMatch(/^started subagent /)
  })

  it('starts the child in the parent directory without changing it', async () => {
    let childCwd: string | undefined
    const ctx = await setup({ provider: 'mock' }, {
      onStart: (request) => { childCwd = request.cwd },
    })
    const parent = modelSelectionSetupAgent(ctx)
    const parentCwd = ctx.workingDirectory.get(parent.session)
    try {
      const result = await callSubagent(ctx, {
        description: 'inspect packages',
        prompt: 'list the packages',
      }, { agent: parent })
      expect(result.isError).toBe(false)
      expect(childCwd).toBe(parentCwd)
      expect(ctx.workingDirectory.get(parent.session)).toBe(parentCwd)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('exposes only task inputs without scheduling controls', async () => {
    const ctx = await setup({ provider: 'mock' })
    const schema = ctx.tools.schemas().find(s => s.name === 'subagent')
    const props = (schema!.parameters as { properties?: Record<string, unknown> }).properties ?? {}
    expect(Object.keys(props).sort()).toEqual([
      'description',
      'name',
      'prompt',
    ])
    expect(schema!.description).not.toContain('job_output')
  })

  it('classifies delegations as concurrency-safe', async () => {
    const ctx = await setup({ provider: 'mock' })
    expect(new ToolExecutionPipeline(ctx).executionMode({
      signal: testToolSignal,
      callId: brandString<ToolCallId>('subagent-first'),
      name: 'subagent',
      arguments: { description: 'do work', prompt: 'Reply OK' },
    })).toEqual({ kind: 'parallel' })
    expect(new ToolExecutionPipeline(ctx).executionMode({
      signal: testToolSignal,
      callId: brandString<ToolCallId>('subagent-second'),
      name: 'subagent',
      arguments: { description: 'do work', prompt: 'Reply OK' },
    })).toEqual({ kind: 'parallel' })
  })

  it('overlaps sibling delegations dispatched concurrently', async () => {
    // Two children each block until both have started: hidden serialization
    // in the tool body, registry pipeline, or provider start path would
    // deadlock here instead of passing silently.
    const started: string[] = []
    let releaseBoth!: () => void
    const bothStarted = new Promise<void>((resolve) => { releaseBoth = resolve })
    const ctx = await setup({ provider: 'mock' }, {
      onStart: (request: SubagentStartRequest) => {
        started.push(request.label ?? '(unlabeled)')
        if (started.length === 2) releaseBoth()
        return bothStarted
      },
    })
    const results = await Promise.all([
      callSubagent(ctx, { description: 'first', prompt: 'p1' }),
      callSubagent(ctx, { description: 'second', prompt: 'p2' }),
    ])
    expect(started.sort()).toEqual(['first', 'second'])
    for (const result of results) expect(result.isError).toBe(false)
  })

  it('registers under a configurable toolName so multiple providers can coexist', async () => {
    // The defining multi-provider use case: two loads, two distinct tool names,
    // each bound to a different provider — the tool registry rejects duplicate
    // names, so a configurable name is what makes this work.
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    await mock.mountScriptedProvider(ctx, { name: 'spawn', reply: 'from spawn' })
    await mock.mountScriptedProvider(ctx, { name: 'acp', reply: 'from acp' })
    await ctx.plugin(tool, { provider: 'spawn', toolName: 'subagent' })
    await ctx.plugin(tool, { provider: 'acp', toolName: 'subagent_acp' })

    const names = ctx.tools.schemas().map(s => s.name).filter(n => n.startsWith('subagent')).sort()
    expect(names).toEqual(['subagent', 'subagent_acp'])

    const parent = (await ctx.agents.create({ sessionId: brandString<SessionId>('multi-provider-parent') })).agent
    const viaSpawn = await executeToolFixture(ctx, { signal: testToolSignal, callId: brandString<ToolCallId>('c-spawn'), name: 'subagent', arguments: { description: 'd', prompt: 'p' }, agent: parent })
    const viaAcp = await executeToolFixture(ctx, { signal: testToolSignal, callId: brandString<ToolCallId>('c-acp'), name: 'subagent_acp', arguments: { description: 'd', prompt: 'p' }, agent: parent })
    expect(text(viaSpawn)).toMatch(/^started subagent /)
    expect(text(viaAcp)).toMatch(/^started subagent /)
  })

  it('skips startup when cancellation wins asynchronous route preflight', async () => {
    const started = vi.fn()
    const ctx = await setup({
      provider: 'mock',
      agentOptions: { provider: 'alpha', model: 'selected-model' },
    }, { onStart: started })
    const parent = modelSelectionSetupAgent(ctx)
    const adapter = new MockAdapter([])
    let releasePreflight!: () => void
    const preflightGate = new Promise<void>((resolve) => { releasePreflight = resolve })
    const resolveModel = vi.spyOn(adapter, 'resolveModel').mockImplementation(async (provider, model) => {
      await preflightGate
      return { provider, id: model, name: model }
    })
    ctx.llm.registerAdapter(['alpha'], adapter)
    const controller = new AbortController()

    const resultPromise = callSubagent(ctx, {
      description: 'cancelled selection',
      prompt: 'do it',
    }, { agent: parent, signal: controller.signal })
    await vi.waitFor(() => { expect(resolveModel).toHaveBeenCalledOnce() })
    controller.abort()
    releasePreflight()
    const result = await resultPromise

    expect(result.isError).toBe(true)
    expect(started).not.toHaveBeenCalled()
  })

  it('rejects startup when the provider changes during asynchronous route preflight', async () => {
    const oldStart = vi.fn()
    const replacementStart = vi.fn(async (): Promise<never> => { throw new Error('replacement provider must not start') })
    const ctx = await setup({
      provider: 'mock',
      withModelSelection: true,
      maxDepth: 'provider-managed',
    }, {
      agentRouteDefaults: { provider: 'alpha', model: 'selected-model' },
      onStart: oldStart,
    })
    const adapter = new MockAdapter([])
    let releasePreflight!: () => void
    const preflightGate = new Promise<void>((resolve) => { releasePreflight = resolve })
    const resolveModel = vi.spyOn(adapter, 'resolveModel').mockImplementation(async (provider, model) => {
      await preflightGate
      return { provider, id: model, name: model }
    })
    ctx.llm.registerAdapter(['alpha'], adapter)

    const pending = callSubagent(ctx, {
      description: 'swapped provider',
      prompt: 'do it',
      provider: 'alpha',
      model: 'selected-model',
    })
    await vi.waitFor(() => { expect(resolveModel).toHaveBeenCalledOnce() })
    await disposeSetupProvider(ctx)
    ctx.subagents.registerProvider({
      name: 'mock',
      capabilities: { agentOptions: true, agentPreset: false, outputSchema: false, depthLimit: false },
      inheritsParentContext: false,
      agentRouteDefaults: { provider: 'beta', model: 'replacement-model' },
      start: replacementStart,
    })
    releasePreflight()

    const result = await pending
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('changed while resolving the child LLM route')
    expect(result.error?.info).toEqual({ name: 'SubagentError', code: 'PROVIDER_CHANGED' })
    expect(oldStart).not.toHaveBeenCalled()
    expect(replacementStart).not.toHaveBeenCalled()
  })

  it('merges model overrides over provider-owned route defaults before preflight', async () => {
    let seen: SubagentStartRequest | undefined
    const ctx = await setup({
      provider: 'mock',
      withModelSelection: true,
      agentOptions: { reasoningEffort: brandString<ReasoningEffortId>('high'), maxTokens: 321 },
      maxDepth: 'provider-managed',
    }, {
      agentRouteDefaults: { provider: 'alpha', model: 'child-model' },
      onStart: (request) => { seen = request },
    })
    ctx.llm.registerAdapter(['alpha'], new MockAdapter([], {
      efforts: [{ id: brandString<ReasoningEffortId>('high'), name: 'High' }],
    }))

    await callSubagent(ctx, {
      description: 'd',
      prompt: 'p',
      provider: 'alpha',
      model: 'child-model',
    })
    const schema = ctx.tools.schemas(modelSelectionSetupAgent(ctx)).find(entry => entry.name === 'subagent')!
    expect((schema.parameters as { properties: Record<string, { description: string }> }).properties['provider']!.description)
      .toContain('to run the subagent on the default model configured for this tool.')
    expect(seen?.agentOptions).toEqual({
      provider: 'alpha',
      model: 'child-model',
      maxTokens: 321,
    })
  })

  it('does not inherit parent effort for a provider-owned route default', async () => {
    let seen: SubagentStartRequest | undefined
    const ctx = await setup({
      provider: 'mock',
      withModelSelection: true,
      parentAgentOptions: {
        provider: 'alpha',
        model: 'child-model',
        reasoningEffort: brandString<ReasoningEffortId>('high'),
      },
      maxDepth: 'provider-managed',
    }, {
      agentRouteDefaults: { provider: 'alpha', model: 'child-model' },
      onStart: (request) => { seen = request },
    })
    ctx.llm.registerAdapter(['alpha'], new MockAdapter([]))
    const parent = modelSelectionSetupAgent(ctx)

    const result = await callSubagent(ctx, {
      description: 'd',
      prompt: 'p',
      provider: 'alpha',
      model: 'child-model',
    }, { agent: parent })

    if (result.isError) throw new Error(text(result))
    expect(result.isError).toBe(false)
    expect(seen?.agentOptions).toEqual({ provider: 'alpha', model: 'child-model' })
  })

  it('defaults toolName and omits agentOptions when apply() is called directly (schema bypass)', async () => {
    // `ctx.plugin` validates+defaults config first (toolName→'subagent', the
    // agentOptions object→{}), so the runtime `?? 'subagent'` fallback and the
    // no-agentOptions branch are only reachable via a direct apply() that
    // bypasses schemastery — the same pattern acp-agent uses for its defaults.
    let seen: { agentOptions?: unknown } | undefined
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    ctx.subagents.registerProvider({
      name: 'bare',
      capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
      inheritsParentContext: false,
      start: async (request) => {
        seen = request
        return {
          id: brandString<SessionId>('bare-child'),
          result: Promise.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' as const }),
          dispose: async () => {},
        }
      },
    })
    // Direct apply with only `provider` — no toolName, no agentOptions.
    tool.apply(ctx, { maxDepth: 'provider-managed', provider: 'bare' })
    await new Promise(r => setTimeout(r, 10))

    expect(ctx.tools.schemas().some(s => s.name === 'subagent')).toBe(true)
    await callSubagent(ctx, { description: 'd', prompt: 'p' })
    expect(seen?.agentOptions).toBeUndefined()
  })

  it('fails loud when invoked without a calling agent', async () => {
    const ctx = await setup({ provider: 'mock' })
    const result = await callSubagent(ctx, { description: 'd', prompt: 'p' }, { agent: undefined })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('requires a calling agent')
    expect(result.error?.info).toEqual({ name: 'ToolContextUnavailableError', code: 'TOOL_CONTEXT_UNAVAILABLE' })
  })

  it('registers when the provider appears LATER — no load-order requirement (Loader starts siblings concurrently)', async () => {
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    // Tool first: no provider yet — the tool must be absent, not broken.
    // Direct apply (schema bypass): also covers the waiting-note's default
    // toolName fallback, which validated config pre-fills.
    tool.apply(ctx, { provider: 'mock' })
    expect(ctx.tools.schemas().some(s => s.name === 'subagent')).toBe(false)
    // Backend arrives (as a delayed sibling fiber would): the tool appears.
    await mock.mountScriptedProvider(ctx, { name: 'mock', reply: 'late but fine' })
    expect(ctx.tools.schemas().some(s => s.name === 'subagent')).toBe(true)
    const result = await callSubagent(ctx, { description: 'd', prompt: 'p' })
    expect(text(result)).toMatch(/^started subagent /)
  })

  it('keeps continuable guidance empty while its provider is absent', async () => {
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    tool.apply(ctx, {
      provider: 'later-continuable',
      maxDepth: 'provider-managed',
    })

    const assembly = await ctx.systemPrompt.assemble()
    expect(assembly.sections.find(section => section.name === 'tool:subagent')?.text).toBe('')
    expect(ctx.tools.schemas().some(schema => schema.name === 'subagent')).toBe(false)
  })

  it('shares delegation guidance across visible tools as providers and plugin fibers change', async () => {
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    const forkTool = await ctx.plugin(tool, { provider: 'fork', toolName: 'subagent_fork' })
    const spawnTool = await ctx.plugin(tool, { provider: 'spawn' })
    expect(await delegationGuidance(ctx)).toEqual([])

    const forkProvider = await mock.mountScriptedProvider(ctx, { name: 'fork', inheritsParentContext: true })
    expect(await delegationGuidance(ctx)).toEqual([
      'Start independent delegations with `subagent_fork` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
    ])
    await mock.mountScriptedProvider(ctx, { name: 'spawn' })
    expect(await delegationGuidance(ctx)).toEqual([
      'Start independent delegations with `subagent` or `subagent_fork` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
    ])

    await forkProvider.dispose()
    expect(await delegationGuidance(ctx)).toEqual([
      'Start independent delegations with `subagent` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
    ])
    await mock.mountScriptedProvider(ctx, { name: 'fork', inheritsParentContext: true })
    await spawnTool.dispose()
    expect(await delegationGuidance(ctx)).toEqual([
      'Start independent delegations with `subagent_fork` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
    ])
    await forkTool.dispose()
    expect(await delegationGuidance(ctx)).toEqual([])
  })

  it('reports the configured concurrency limit and follows live edits', async () => {
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    const config = await liveConfig(ctx, SubagentRuntime, { maxActiveSubagents: 3 })
    await mock.mountScriptedProvider(ctx, { name: 'mock' })
    await ctx.plugin(tool, { provider: 'mock' })
    expect((await delegationGuidance(ctx)).join('\n')).toContain('The concurrency limit of all the subagents is 3.')
    await config.update({ maxActiveSubagents: 5 })
    const guidance = (await delegationGuidance(ctx)).join('\n')
    expect(guidance).toContain('The concurrency limit of all the subagents is 5.')
    expect(guidance).not.toContain('The concurrency limit of all the subagents is 3.')
  })

  it('shares guidance only among the viewing agent\'s visible delegation definitions', async () => {
    const ctx = await setup({ provider: 'mock' })
    await ctx.plugin(tool, { provider: 'mock', toolName: 'subagent_fork' })
    const unrelated = await setup({ provider: 'mock', toolName: 'other_delegate' })
    const parent = (await ctx.agents.create({ sessionId: brandString<SessionId>('guidance-parent') })).agent
    const peer = (await ctx.agents.create({ sessionId: brandString<SessionId>('guidance-peer') })).agent
    const showSpawn = parent.ctx.tools.restrict({ deny: ['subagent'] })
    expect(await delegationGuidance(ctx, parent)).toEqual([
      'Start independent delegations with `subagent_fork` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
    ])
    expect(await delegationGuidance(ctx, peer)).toEqual([
      'Start independent delegations with `subagent` or `subagent_fork` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
    ])
    expect(await delegationGuidance(unrelated)).toEqual([
      'Start independent delegations with `other_delegate` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
    ])
    showSpawn()

    const restoreDefinition = parent.ctx.tools.register({
      ...ctx.tools.get('subagent')!, description: 'Scoped tool without delegation guidance.',
    })
    expect(await delegationGuidance(ctx, parent)).toEqual([
      'Start independent delegations with `subagent_fork` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
    ])
    restoreDefinition()
    expect(await delegationGuidance(ctx, parent)).toEqual([
      'Start independent delegations with `subagent` or `subagent_fork` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
    ])
    parent.ctx.tools.restrict({ deny: ['subagent', 'subagent_fork'] })
    expect(await delegationGuidance(ctx, parent)).toEqual([])
  })

  it('mirrors the provider lifecycle: gone on backend dispose, re-derived wording on re-registration', async () => {
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    const backend = await mock.mountScriptedProvider(ctx, { name: 'mock' }) // fresh conversation (descriptor: false)
    await ctx.plugin(tool, { provider: 'mock' })
    expect(ctx.tools.schemas().find(s => s.name === 'subagent')!.description).toContain('works in its own context')

    // Backend unloads (HMR shape): the tool must not outlive its provider.
    await backend.dispose()
    expect(ctx.tools.schemas().some(s => s.name === 'subagent')).toBe(false)

    // Backend reloads with a DIFFERENT conversation-history descriptor: the wording is re-derived
    // from the fresh provider, not served stale from the first mount.
    await mock.mountScriptedProvider(ctx, { name: 'mock', inheritsParentContext: true })
    expect(ctx.tools.schemas().find(s => s.name === 'subagent')!.description).toContain('inherits this conversation')
  })

  it('the tool PLUGIN fiber owns its lifecycle listeners: disposal unmounts, and a disposed fiber never zombie-mounts', async () => {
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)

    // Arm 1: a mounted tool and its prompt section die with the plugin fiber;
    // the provider survives.
    ctx.subagents.registerProvider({
      name: 'continuable',
      capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
      inheritsParentContext: false,
      start: async () => { throw new Error('lifecycle test does not start a child') },
      prepareContinuable: async () => ({}),
    })
    const mounted = await ctx.plugin(tool, {
      provider: 'continuable',
      maxDepth: 'provider-managed',
    })
    expect(ctx.tools.schemas().some(s => s.name === 'subagent')).toBe(true)
    const session = Session.create(brandString<SessionId>('tool-subagent-disposal'))
    const initial = await ctx.systemPrompt.assemble({ session })
    expect(initial.sections.some(s => s.name === 'tool:subagent')).toBe(true)
    for (const message of admittedMessages(initial)) {
      session.append('system/message', { turn: 1, step: 1, message }, { surfaceOp: 'append' })
    }
    await mounted.dispose()
    expect(ctx.tools.schemas().some(s => s.name === 'subagent')).toBe(false)
    const retirement = await ctx.systemPrompt.assemble({ session })
    expect(admittedMessages(retirement).flatMap(message => message.source.sections ?? []))
      .toContainEqual(expect.objectContaining({ name: 'tool:subagent', state: 'retired' }))
    expect(admittedMessages(retirement).flatMap(message => message.content))
      .toContainEqual({ type: 'text', text: 'The subagent tool is no longer available. Its instructions no longer apply.' })
    expect((await ctx.systemPrompt.assemble()).sections.some(s => s.name === 'tool:subagent')).toBe(false)
    expect(ctx.subagents.getProvider('continuable')).toBeDefined()

    // Arm 2: a fiber disposed while WAITING must not react to the provider
    // arriving later — a surviving listener would re-register a tool that no
    // live plugin owns (the zombie mount).
    const waiting = await ctx.plugin(tool, { provider: 'later', toolName: 'subagent_later' })
    await waiting.dispose()
    await mock.mountScriptedProvider(ctx, { name: 'later' })
    expect(ctx.tools.schemas().some(s => s.name === 'subagent_later')).toBe(false)
  })

  it('ignores lifecycle events for OTHER providers', async () => {
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    await mock.mountScriptedProvider(ctx, { name: 'mock' })
    await ctx.plugin(tool, { provider: 'mock' })
    // An unrelated provider registering (added-event with another name) and
    // unregistering (removed-event with another name) must not touch the tool.
    const other = await mock.mountScriptedProvider(ctx, { name: 'other', inheritsParentContext: true })
    expect(ctx.tools.schemas().filter(s => s.name === 'subagent')).toHaveLength(1)
    expect(ctx.tools.schemas().find(s => s.name === 'subagent')!.description).toContain('works in its own context')
    await other.dispose()
    expect(ctx.tools.schemas().some(s => s.name === 'subagent')).toBe(true)
  })

  it('derives spawn-shaped wording from a fresh-conversation provider (default mock)', async () => {
    const ctx = await setup({ provider: 'mock' })
    const schema = ctx.tools.schemas().find(s => s.name === 'subagent')!
    expect(schema.description).toContain('works in its own context')
    const props = (schema.parameters as { properties: Record<string, { description: string }> }).properties
    expect(props['prompt']!.description).toContain('include everything it needs')
  })

  it('derives inherited-context wording from a seeded-conversation provider', async () => {
    const ctx = await setup({
      provider: 'mock',
      toolName: 'subagent',
    }, { inheritsParentContext: true })
    const schema = ctx.tools.schemas().find(s => s.name === 'subagent')!
    expect(schema.description).toContain('inherits this conversation')
    expect(schema.description).not.toContain('does not see this conversation')
    expect(schema.description).not.toContain('Inspect options with `list_subagent_models`')
    const props = (schema.parameters as { properties: Record<string, { description: string }> }).properties
    expect(props['prompt']!.description).toContain('completed turns')
  })

  it('skips provider startup for an already-aborted signal', async () => {
    const sawAborted = vi.fn()
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    ctx.subagents.registerProvider({
      name: 'spy',
      capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
      inheritsParentContext: false,
      start: async (request) => {
        if (request.signal.aborted) sawAborted()
        throw new Error('start aborted')
      },
    })
    await ctx.plugin(tool, { provider: 'spy', maxDepth: 'provider-managed' })

    const controller = new AbortController()
    controller.abort() // already aborted BEFORE the tool runs
    const result = await callSubagent(ctx, { description: 'd', prompt: 'p' }, { signal: controller.signal })
    expect(sawAborted).not.toHaveBeenCalled()
    expect(result.isError).toBe(true)
    expect(result.error).toEqual({
      message: 'tool call aborted before dispatch',
      info: { name: 'AbortError', code: TOOL_ABORTED_BEFORE_DISPATCH },
    })
  })

  it('tools depend on the service: no `subagent` tool without ctx.subagents', async () => {
    const ctx = await projectedContext()
    // No SubagentRuntime mounted. The tool injects its required services so its
    // apply never runs; the tool is absent rather than half-registered.
    let booted = true
    try {
      await ctx.plugin(tool, { provider: 'mock' })
      await new Promise(r => setTimeout(r, 20))
    } catch {
      booted = false
    }
    // Either it never booted, or it booted but registered no tool.
    const present = ctx.get('tools')?.schemas().some(s => s.name === 'subagent') ?? false
    expect(booted && present).toBe(false)
  })

  it('has the namespace-plugin export shape (no stray default) so the Loader keeps name/inject/Config/apply', () => {
    // Postmortem 0001 guard: this plugin HAS an explicit `inject`, so
    // a stray `export default apply` would collapse the module via
    // `unwrapExports` (`exports.default ?? exports`), DROP `inject`, and crash at
    // load with "cannot get property … without inject". Guard the shape directly.
    expect('default' in tool).toBe(false)
    expect(tool.name).toBe('tool-subagent')
    expect(tool.inject).toEqual(['tools', 'subagents', 'systemPrompt'])

    const loader = Object.create(Loader.prototype) as Loader
    const unwrapped = loader.unwrapExports(tool) as Record<string, unknown>
    expect(unwrapped).toBe(tool)
    expect(unwrapped.name).toBe('tool-subagent')
    expect(unwrapped.inject).toEqual(['tools', 'subagents', 'systemPrompt'])
    expect(typeof unwrapped.apply).toBe('function')
    expect(unwrapped.Config).toBeDefined()
  })

  it('passes maxDepth config through to the start request', async () => {
    let seen: { maxDepth?: number } | undefined
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    ctx.subagents.registerProvider({
      name: 'capture2',
      capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: true },
      inheritsParentContext: false,
      start: async (request) => {
        seen = request
        return {
          id: brandString<SessionId>('capture2-child'),
          result: Promise.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' as const }),
          dispose: async () => {},
        }
      },
    })
    await ctx.plugin(tool, {
      provider: 'capture2',
      maxDepth: 2,
    })

    await callSubagent(ctx, { description: 'd', prompt: 'p' })
    expect(seen?.maxDepth).toBe(2)
  })

  it.each([
    { label: 'a string', value: '1' as unknown as number },
    { label: 'NaN', value: Number.NaN },
    { label: 'positive infinity', value: Number.POSITIVE_INFINITY },
    { label: 'negative infinity', value: Number.NEGATIVE_INFINITY },
    { label: 'a negative integer', value: -1 },
    { label: 'a fractional number', value: 1.5 },
    { label: 'negative zero', value: -0 },
    { label: 'an unsafe integer', value: Number.MAX_SAFE_INTEGER + 1 },
  ])('rejects maxDepth=$label when the plugin loads', async ({ value }) => {
    await expect(setup({ provider: 'mock', maxDepth: value }))
      .rejects.toThrow()
  })

  it('validates maxDepth during initialization without Schemastery', async () => {
    const ctx = await projectedContext()
    expect(() => {
      tool.apply(ctx, {
        provider: 'unused',
        maxDepth: Number.NaN,
      })
    }).toThrow('subagent maxDepth must be a non-negative safe integer')
  })

  it.each([
    { persona: 'Child persona' },
    { toolFilter: { deny: ['subagent'] } },
    { toolFilter: {} },
    { persona: undefined },
  ])('rejects removed composition configuration at plugin load: %j', async (removed) => {
    await expect(setup({ provider: 'mock', ...removed }))
      .rejects.toThrow(/no longer supported; configure persona and tool plugins in an Agent Preset/)
  })

  it('an omitted agentOptions does not materialize an empty object onto the request', async () => {
    // An omitted `agentOptions` materializes `{}` without the forced default,
    // which reads as present and puts a dishonest `agentOptions: {}` on every
    // start request.
    let seen: { agentOptions?: unknown } | undefined
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    ctx.subagents.registerProvider({
      name: 'capture4',
      capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
      inheritsParentContext: false,
      start: async (request) => {
        seen = request
        return {
          id: brandString<SessionId>('capture4-child'),
          result: Promise.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' as const }),
          dispose: async () => {},
        }
      },
    })
    await ctx.plugin(tool, { provider: 'capture4', maxDepth: 'provider-managed' })
    await callSubagent(ctx, { description: 'd', prompt: 'p' })
    expect(seen).toBeDefined()
    expect(seen).not.toHaveProperty('agentOptions')
  })

})

describe('dsh-tool-subagent local activation', () => {
  const fixtures: { ctx: Context; root: string }[] = []
  afterEach(async () => {
    for (const { ctx, root } of fixtures.splice(0)) {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  /** Boot the real continuable stack without any model-facing follow-up adapter. */
  async function continuableSetup(
    options: Pick<toolConfig, 'modelSelection' | 'modelDiscovery' | 'codingPair' | 'maxDepth' | 'agentOptions'> = {},
    childRun: 'complete' | 'hang' = 'complete',
  ) {
    const { modelSelection } = options
    const ctx = new Context()
    const root = mkdtempSync(path.join(tmpdir(), 'dsh-tool-subagent-continuable-'))
    fixtures.push({ ctx, root })
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(JsonlSessionPersistence, { root })
    await ctx.plugin(AgentLoop, { agents: [] })
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    const spawn = await ctx.plugin(SubagentSpawn, { providerName: 'spawn' })
    const toolFiber = await ctx.plugin(tool, { provider: 'spawn', ...options })
    ctx.llm.registerAdapter(['mock'], new MockAdapter(
      childRun === 'hang' ? ['hang'] : [textResponse('continuable answer')],
      modelSelection ? {
        efforts: [
          { id: brandString<ReasoningEffortId>('low'), name: 'Low' },
          { id: brandString<ReasoningEffortId>('high'), name: 'High' },
        ],
        defaultEffort: brandString<ReasoningEffortId>('low'),
      } : undefined,
    ))
    const parent = await ctx.agentLoop.create(brandString<SessionId>('parent'), { provider: 'mock', model: 'mock' })
    return { ctx, parent, spawn, toolFiber }
  }

  async function startCodingPartner(ctx: Context, parent: Agent) {
    const toolSet = await ctx.tools.resolve({ agent: parent, modelSelection: { provider: 'mock', model: 'mock' }, signal: testToolSignal })
    try {
      return await executeToolFixture(ctx, { agent: parent, name: 'subagent', signal: testToolSignal,
        toolSet, callId: brandString<ToolCallId>('handoff'), arguments: { prompt: 'Edit draft B.', lead_scope: 'I will plan and review draft A.' } })
    } finally { toolSet.dispose() }
  }

  it.each([undefined, 'high'] as const)('starts the explicitly selected parent model with effort %s', async (effort) => {
    const { ctx, parent } = await continuableSetup({ modelSelection: true })
    parent.options.reasoningEffort = brandString<ReasoningEffortId>('high')
    let child: Agent | undefined
    ctx.on('subagent/start', (info) => { child = ctx.agents.get(info.id) })
    const result = await callSubagent(ctx, {
      description: 'selected model', prompt: 'work', provider: 'mock', model: 'mock',
      ...effort === undefined ? {} : { reasoning_effort: effort },
    }, { agent: parent })
    expect(result.isError, text(result)).toBe(false)
    expect(child).toBeDefined()
    await child!.whenIdle()
    expect(child!.session.requestHeader()?.config.reasoningEffort).toBe(effort ?? 'low')
    expect(parent.options.reasoningEffort).toBe('high')
  })

  it('classifies local activations concurrency-safe', async () => {
    const { ctx } = await continuableSetup()
    expect(new ToolExecutionPipeline(ctx).executionMode({
      signal: testToolSignal,
      callId: brandString<ToolCallId>('subagent-continuable'),
      name: 'subagent',
      arguments: { description: 'do work', prompt: 'Reply OK' },
    })).toEqual({ kind: 'parallel' })
  })

  it('hands off a readable assignment without serializing the lead conversation', async () => {
    const { ctx, parent } = await continuableSetup({ codingPair: true, maxDepth: 'provider-managed' })
    const assign = ctx.tools.get('subagent')!
    const exec = {
      name: assign.name, arguments: {}, signal: testToolSignal,
      callId: brandString<ToolCallId>('message'), rootCallId: brandString<ToolCallId>('message'),
      token: Symbol('message') as ToolExecutionToken,
      deferContext: vi.fn(), concludeTurn: vi.fn(),
    }
    await expect(assign.execute({ prompt: 'Edit B.', lead_scope: 'Plan and review A.' }, exec)).rejects.toMatchObject({ code: 'TOOL_CONTEXT_UNAVAILABLE' })
    const started = await assign.execute({ prompt: 'Edit draft B.', lead_scope: 'I will plan and review draft A.' }, {
      ...exec, agent: parent,
    })
    expect(started).toEqual({ kind: 'activation', name: 'coder' })
    await ctx.subagents.waitForTreeWork(parent)
    const [child] = ctx.sessionProjections.snapshot(parent.session).values.subagentCatalog ?? []
    expect(child).toMatchObject({ mode: 'continuable', name: 'coder' })
    const stored = await loadStoredSession(ctx.sessionPersistence, child!.id)
    const deliveries = stored.events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'agent-message'
      ? event.data.content.filter(block => block.type === 'text').map(block => block.text) : [])
    expect(deliveries.find(value => value.startsWith('Assignment:'))).toBe([
      'Assignment:',
      'Edit draft B.',
      '',
      'Lead scope:',
      'I will plan and review draft A.',
      '',
      'Coordination directory:',
      '.agents/pair/session-parent',
    ].join('\n'))
    expect(deliveries.join('\n')).not.toContain('leader_conversation')
    expect(exec.concludeTurn).not.toHaveBeenCalled()
  })

  it('keeps the zero delegation depth configured for a coding pair', async () => {
    const { ctx, parent } = await continuableSetup({ codingPair: true, maxDepth: 0 })
    expect((await startCodingPartner(ctx, parent)).error?.info?.code).toBe('DEPTH_EXCEEDED')
  })

  it('fails visibly when the child catalog projection is unavailable', async () => {
    const { ctx, parent } = await continuableSetup({ codingPair: true })
    const snapshot = ctx.sessionProjections.snapshot(parent.session, ['subagentCatalog'])
    const projection = vi.spyOn(ctx.sessionProjections, 'snapshot').mockReturnValueOnce({ ...snapshot, values: {} })
    await expect(ctx.tools.resolve({
      agent: parent, modelSelection: { provider: 'mock', model: 'mock' }, signal: testToolSignal,
    })).rejects.toMatchObject({
      code: 'TOOL_ACTIVATION_FAILED',
      cause: { code: 'SUBAGENT_CONTROL_PROJECTIONS_UNAVAILABLE' },
    })
    projection.mockRestore()
  })

  function inspectWorkspace(ctx: Context, agent: Agent) {
    for (const name of ['read', 'glob', 'bash']) ctx.tools.register(defineContentToolFixture({
      name, description: 'Inspect the workspace.', parameters: {}, execute: async () => [],
    }))
    return async (turn: number, step: number, name = 'glob') => {
      agent.session.append('step/start', { turn, step })
      const result = await executeToolFixture(ctx, {
        agent, name, arguments: {}, signal: testToolSignal, callId: brandString<ToolCallId>(`inspect-${turn}-${step}`),
      })
      expect(result.isError, text(result)).toBe(false)
      agent.session.append('step/end', { turn, step })
      return result
    }
  }

  it('keeps workspace tools available and changes the reminder when coder is running', async () => {
    const { ctx, parent, toolFiber } = await continuableSetup({ codingPair: true }, 'hang')
    const inspect = inspectWorkspace(ctx, parent)
    ctx.tools.register(defineContentToolFixture({
      name: 'wait_agent', description: 'Wait for agent input.', parameters: {}, execute: async () => [],
    }))
    const contexts = (await ctx.systemPrompt.assemble(assembleContextFor(parent))).contexts
    expect(contexts.find(value => value.name === 'coding-pair-coordination')?.text)
      .toContain('Coding-pair coordination directory: `.agents/pair/session-parent`')
    expect((await ctx.systemPrompt.assemble()).contexts.some(value => value.name === 'coding-pair-coordination' && value.text)).toBe(false)
    parent.session.append('turn/start', { turn: 1 })
    const firstInspection = await inspect(1, 1, 'read')
    expect(firstInspection.additionalContexts?.flatMap(message => message.content
      .filter(block => block.type === 'text').map(block => block.text))).toEqual([
      expect.stringContaining('Start coder with subagent'),
    ])
    expect(ctx.tools.get('read', parent)).toBeDefined()
    const started = await startCodingPartner(ctx, parent)
    expect(started.value).toEqual({ kind: 'activation', name: 'coder' })
    const [child] = ctx.sessionProjections.snapshot(parent.session).values.subagentCatalog ?? []
    await vi.waitFor(() => { expect(ctx.agents.get(child!.id)?.status).toBe('running') })
    const secondInspection = await inspect(1, 2, 'bash')
    const reminder = secondInspection.additionalContexts?.[0]
    expect(reminder?.source).toMatchObject({ kind: 'coding-pair-lead-reminder', summary: 'Wait for coder' })
    expect(reminder?.content).toEqual([expect.objectContaining({
      type: 'text', text: expect.stringContaining('wait_agent({ timeout_ms: 3600000 })'),
    })])
    expect(ctx.tools.get('glob', parent)).toBeDefined()
    expect(ctx.tools.get('subagent', parent)).toBeDefined()
    parent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    expect(ctx.tools.get('read', parent)).toBeDefined()
    parent.session.append('turn/start', { turn: 2 })
    await inspect(2, 1)
    await toolFiber.dispose()
    expect(ctx.tools.get('read', parent)).toBeDefined()
  })

  it('adds one planning reminder for a batch of repository calls and resets at the next step', async () => {
    const { ctx, parent } = await continuableSetup({ codingPair: true })
    inspectWorkspace(ctx, parent)
    const toolSet = await ctx.tools.resolve({
      agent: parent, modelSelection: { provider: 'mock', model: 'mock' }, signal: testToolSignal,
    })
    try {
      parent.session.append('turn/start', { turn: 1 })
      parent.session.append('step/start', { turn: 1, step: 1 })
      const first = await ctx.tools.execute({
        agent: parent, signal: testToolSignal, toolSet,
        calls: ['read', 'bash'].map((name, index) => ({
          type: 'tool-call' as const,
          id: brandString<ToolCallId>(`batch-${index}`),
          name,
          arguments: '{}',
        })),
      })
      expect(first.additionalContexts).toHaveLength(1)
      parent.session.append('step/end', { turn: 1, step: 1 })
      parent.session.append('step/start', { turn: 1, step: 2 })
      const second = await ctx.tools.execute({
        agent: parent, signal: testToolSignal, toolSet,
        calls: [{ type: 'tool-call', id: brandString<ToolCallId>('next-step'), name: 'read', arguments: '{}' }],
      })
      expect(second.additionalContexts).toHaveLength(1)
      parent.session.append('step/end', { turn: 1, step: 2 })
      parent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    } finally {
      toolSet.dispose()
    }
  })

  it.each(['depth', 'provider'] as const)('preserves workspace tools when delegation is unavailable due to %s', async (cause) => {
    const { ctx, parent, spawn } = await continuableSetup({ codingPair: true, maxDepth: cause === 'depth' ? 0 : 1 })
    if (cause === 'provider') await spawn.dispose()
    const contexts = (await ctx.systemPrompt.assemble(assembleContextFor(parent))).contexts
    expect(contexts.some(value => value.name === 'coding-pair-coordination' && value.text)).toBe(true)
    parent.session.append('turn/start', { turn: 1 })
    await inspectWorkspace(ctx, parent)(1, 1)
    expect(ctx.tools.get('read', parent)).toBeDefined()
  })

  it('asks for the two shares and inherits the lead model even when other routes are available', async () => {
    const { ctx, parent } = await continuableSetup({
      codingPair: true, modelSelection: true, modelDiscovery: true, agentOptions: { maxTokens: 321 },
    })
    await liveConfig(ctx, SubagentModelSelectionConfig, { enabled: true, allowedModels: [{ provider: 'review', model: 'alternate' }] })
    const schemas = ctx.tools.schemas(parent)
    expect(schemas.map(tool => tool.name)).not.toContain('list_subagent_models')
    const parameters = schemas.find(tool => tool.name === 'subagent')!.parameters
    expect(Object.keys(parameters.properties ?? {})).toEqual(['prompt', 'lead_scope'])
    expect(parameters.required).toEqual(['prompt', 'lead_scope'])
    const childOptions = vi.fn()
    ctx.on('subagent/start', ({ id }) => { childOptions(ctx.agents.get(id)?.options) })
    const started = await startCodingPartner(ctx, parent)
    expect(started.value).toEqual({ kind: 'activation', name: 'coder' })
    expect(text(started)).toContain('I will plan and review draft A.')
    expect(childOptions).toHaveBeenCalledWith(expect.objectContaining({ provider: 'mock', model: 'mock', maxTokens: 321 }))
    await ctx.subagents.waitForTreeWork(parent)
  })

  it('starts the partner once and ignores an identical concurrent assignment', async () => {
    const { ctx, parent } = await continuableSetup({ codingPair: true })
    const toolSet = await ctx.tools.resolve({
      agent: parent, modelSelection: { provider: 'mock', model: 'mock' }, signal: testToolSignal,
    })
    try {
      const results = await Promise.all(['first', 'duplicate'].map(callId => executeToolFixture(ctx, {
        agent: parent, toolSet, name: 'subagent', callId: brandString<ToolCallId>(callId), signal: testToolSignal,
        arguments: { prompt: 'Implement the fix.', lead_scope: 'Plan and review the fix.' },
      })))
      expect(results.map(result => result.value)).toEqual([
        { kind: 'activation', name: 'coder' }, { kind: 'duplicate', name: 'coder' },
      ])
      expect(text(results[1]!)).toContain('Ignored duplicate assignment for coder')
      const sequential = await executeToolFixture(ctx, {
        agent: parent, toolSet, name: 'subagent', callId: brandString<ToolCallId>('sequential-duplicate'), signal: testToolSignal,
        arguments: { prompt: 'Implement the fix.', lead_scope: 'Plan and review the fix.' },
      })
      expect(sequential.value).toEqual({ kind: 'duplicate', name: 'coder' })
      expect(ctx.sessionProjections.snapshot(parent.session).values.subagentCatalog).toHaveLength(1)
      await ctx.subagents.waitForTreeWork(parent)
    } finally {
      toolSet.dispose()
    }
  })

  it('admits concurrent handoffs in order after an earlier start fails', async () => {
    const { ctx, parent } = await continuableSetup({ codingPair: true, modelSelection: true })
    parent.options.provider = 'batch'
    ctx.llm.registerAdapter(['batch'], new MockAdapter([
      textResponse('Docs reviewed.'), textResponse('Code reviewed.'), textResponse('All reviewed.'),
    ]))
    const toolSet = await ctx.tools.resolve({ agent: parent, modelSelection: { provider: 'batch', model: 'mock' }, signal: testToolSignal })
    try {
      vi.spyOn(ctx.subagents, 'startActivation').mockRejectedValueOnce(new Error('Start unavailable'))
      const results = await Promise.all(['First', 'First', 'Code'].map((prompt, index) => executeToolFixture(ctx, {
        agent: parent, toolSet, name: 'subagent', callId: brandString<ToolCallId>(`${prompt}-${index}`), signal: testToolSignal,
        arguments: { prompt, lead_scope: 'Plan and review the CLI.' },
      })))
      expect(results[0]?.error?.message).toBe('Start unavailable')
      expect(results.slice(1).map(result => result.value)).toEqual([
        { kind: 'activation', name: 'coder' }, { kind: 'queued', name: 'coder' },
      ])
      expect(text(results[2]!)).toContain('Queued assignment for coder.')
      await ctx.subagents.waitForTreeWork(parent)
    } finally { toolSet.dispose() }
  })

  it('keeps both partners productive while enforcing the single-partner admission rule', async () => {
    const { ctx, parent } = await continuableSetup({ codingPair: true })
    ctx.tools.register(defineContentToolFixture({
      name: 'inspect', description: 'Inspect shared work.', parameters: {}, execute: async () => [],
    }))
    const ready = Promise.withResolvers<Agent>()
    const release = Promise.withResolvers<undefined>()
    const off = ctx.on('agent/pre-step', async ({ agent }, next) => {
      if (agent.session.header.parentSession === parent.id) {
        ready.resolve(agent)
        await release.promise
      }
      return next()
    })
    const call = async (agent: Agent, name: string, args = {}) => {
      const toolSet = await ctx.tools.resolve({ agent, modelSelection: { provider: 'mock', model: 'mock' }, signal: testToolSignal })
      try {
        return await executeToolFixture(ctx, {
          agent, toolSet, name, arguments: args, callId: brandString<ToolCallId>(name), signal: testToolSignal,
        })
      } finally { toolSet.dispose() }
    }
    const start = {
      parent, provider: 'spawn', name: 'coder', delivery: 'parent' as const, prompt: [], label: 'Review', signal: testToolSignal,
    }
    try {
      expect((await call(parent, 'inspect')).isError).toBe(false)
      await expect(ctx.subagents.startActivation({ ...start, delivery: 'caller' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
      await expect(ctx.subagents.startActivation({ ...start, name: 'extra' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
      await ctx.subagents.startActivation(start)
      const coder = await ready.promise
      await expect(ctx.subagents.startActivation({ ...start, parent: coder })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
      await expect(ctx.subagents.startActivation(start)).rejects.toMatchObject({ code: 'DUPLICATE_AGENT_NAME' })
      expect((await call(parent, 'inspect')).isError).toBe(false)
      expect((await call(coder, 'inspect')).isError).toBe(false)
      release.resolve(undefined)
      await ctx.subagents.waitForTreeWork(parent)
      expect((await call(parent, 'inspect')).isError).toBe(false)
    } finally { release.resolve(undefined); off() }
  })

  it('starts a local activation and returns only its name in the tool receipt', async () => {
    const { ctx, parent } = await continuableSetup()
    const schema = ctx.tools.schemas().find(s => s.name === 'subagent')!
    // Continuable delegation has no Task, so the schema promises no collection.
    expect(schema.description).not.toContain('job_output')
    expect(schema.description).not.toContain('job_kill')
    expect(schema.description).toContain('send_message')
    expect(schema.description).toContain('steer it while running')
    expect(schema.description).not.toContain('send_message` starts a later turn')
    expect(schema.description).toContain('immediately returns its name')
    expect(schema.description).not.toContain('never poll or wait on it')
    const properties = (schema.parameters as {
      properties: Record<string, { description?: string }>
    }).properties
    expect(properties.run_in_background).toBeUndefined()
    const assembly = await ctx.systemPrompt.assemble(assembleContextFor(parent))
    const guidance = assembly.sections.find(section => section.name === 'tool:subagent')
    expect(guidance?.text).toBe('Start independent delegations with `subagent` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.')

    const started = await callSubagent(
      ctx,
      { description: 'continuable work', prompt: 'dig in' },
      { agent: parent },
    )
    expect(started.isError, text(started)).toBe(false)
    expect(text(started)).toBe('started subagent agent-1')
    const childId = ctx.sessionProjections.snapshot(parent.session).values.subagentCatalog?.find(entry => entry.mode === 'continuable' && entry.name === 'agent-1')?.id
    expect(childId).toBeDefined()
    expect(started.isError ? undefined : started.value).toEqual({ kind: 'activation', name: 'agent-1' })
    // No Task was created for the continuable child.

    await vi.waitFor(() => {
      expect(ctx.agents.get(brandString<SessionId>(childId!))).toBeUndefined()
    }, { timeout: 5_000 })
    // The child id names a durable session carrying its continuation descriptor.
    const loaded = await loadStoredSession(ctx.sessionPersistence, brandString<SessionId>(childId!))
    expect(loaded.events.some(event => event.type === 'subagent/descriptor')).toBe(true)
    expect(loaded.events.some(event => event.type === 'assistant/message')).toBe(true)
  })

  it('starts a child under a requested name and rejects a sibling with the same name', async () => {
    const { ctx, parent } = await continuableSetup()
    const named = await callSubagent(ctx, { description: 'review', prompt: 'review it', name: 'reviewer' }, { agent: parent })
    expect(named.isError, text(named)).toBe(false)
    expect(text(named)).toBe('started subagent reviewer')
    const childId = ctx.sessionProjections.snapshot(parent.session).values.subagentCatalog?.find(entry => entry.mode === 'continuable' && entry.name === 'reviewer')?.id
    expect(childId).toBeDefined()
    expect(ctx.tools.get('subagent')?.output.presentationMeta?.({}, { kind: 'activation', name: 'reviewer' }))
      .toEqual({ kind: 'activation', name: 'reviewer' })
    const duplicate = await callSubagent(ctx, { description: 'review again', prompt: 'review it', name: 'reviewer' }, { agent: parent })
    expect(duplicate.isError).toBe(true)
    expect(text(duplicate)).toContain('agent name "reviewer" is already used by another subagent you created')
    await vi.waitFor(() => {
      expect(ctx.agents.get(brandString<SessionId>(childId!))).toBeUndefined()
    }, { timeout: 5_000 })
  })

  it('hides continuable guidance when the current agent cannot see the tool', async () => {
    const { ctx, parent } = await continuableSetup()
    parent.ctx.tools.restrict({ deny: ['subagent'] })

    expect(ctx.tools.get('subagent', parent)).toBeUndefined()
    const assembly = await ctx.systemPrompt.assemble(assembleContextFor(parent))
    expect(assembly.sections.find(section => section.name === 'tool:subagent')?.text).toBe('')
  })

  it('isolates a cancelled continuable preparation from a concurrent sibling', async () => {
    const { ctx, parent } = await continuableSetup()
    const bothPreparing = Promise.withResolvers<undefined>()
    const releasePreparations = Promise.withResolvers<undefined>()
    const cancelled = new AbortController()
    let preparationCount = 0
    let cancelledChildId: SessionId | undefined
    let survivingChildId: SessionId | undefined
    ctx.subagents.registerProvider({
      name: 'gated',
      capabilities: { agentOptions: false, agentPreset: false, outputSchema: true, depthLimit: true },
      inheritsParentContext: false,
      start: async () => { throw new Error('continuable policy must not start a one-shot child') },
      prepareContinuable: async (request) => {
        preparationCount += 1
        if (preparationCount === 2) bothPreparing.resolve(undefined)
        await releasePreparations.promise
        if (request.signal.aborted) cancelledChildId = request.sessionId
        else survivingChildId = request.sessionId
        return {}
      },
    })
    tool.apply(ctx, {
      provider: 'gated',
      toolName: 'subagent_gated',
      maxDepth: 3,
    })

    const execute = (callId: string, description: string, signal: AbortSignal) => executeToolFixture(ctx, {
      signal,
      callId: brandString<ToolCallId>(callId),
      name: 'subagent_gated',
      arguments: { description, prompt: 'work' },
      agent: parent,
    })
    const cancelledResult = execute('continuable-cancelled', 'cancelled sibling', cancelled.signal)
    const survivingResult = execute('continuable-surviving', 'surviving sibling', testToolSignal)
    await bothPreparing.promise
    cancelled.abort()
    releasePreparations.resolve(undefined)

    const [failed, succeeded] = await Promise.all([cancelledResult, survivingResult])
    expect(preparationCount).toBe(2)
    expect(failed.isError).toBe(true)
    expect(succeeded.isError, text(succeeded)).toBe(false)
    expect(cancelledChildId).toBeDefined()
    expect(survivingChildId).toBeDefined()
    expect(ctx.agents.get(cancelledChildId!)).toBeUndefined()
    await expect(loadStoredSession(ctx.sessionPersistence, cancelledChildId!)).rejects.toThrow(/not found/)

    expect(succeeded.isError ? undefined : succeeded.value).toEqual({
      kind: 'activation',
      name: 'agent-2',
    })
    await vi.waitFor(() => {
      expect(ctx.agents.get(survivingChildId!)).toBeUndefined()
    }, { timeout: 5_000 })
    const loaded = await loadStoredSession(ctx.sessionPersistence, survivingChildId!)
    expect(loaded.events.some(event => event.type === 'subagent/descriptor')).toBe(true)
    expect(loaded.events.some(event => event.type === 'assistant/message')).toBe(true)
  })

})

describe('depth budget configuration', () => {
  /** Mount the tool over a request-capturing provider with full capabilities. */
  async function captureSetup(config: Omit<toolConfig, 'provider'> = {}) {
    const requests: SubagentStartRequest[] = []
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    ctx.subagents.registerProvider({
      name: 'capture',
      capabilities: { agentOptions: false, agentPreset: false, outputSchema: true, depthLimit: true },
      inheritsParentContext: false,
      start: async (request) => {
        requests.push(request)
        return {
          id: brandString<SessionId>(`capture-child-${requests.length}`),
          result: Promise.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' as const }),
          dispose: async () => {},
        }
      },
    })
    await ctx.plugin(tool, { provider: 'capture', ...config })
    return { ctx, requests }
  }

  it('defaults maxDepth to 1 and forwards it in the start request', async () => {
    const { ctx, requests } = await captureSetup()
    await callSubagent(ctx, { description: 'd', prompt: 'p' })
    expect(requests[0]?.label).toBe('d')
    expect(requests[0]?.maxDepth).toBe(1)
  })

  it('rejects a numeric maxDepth on a provider without the depthLimit capability at mount', async () => {
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    ctx.subagents.registerProvider({
      name: 'no-depth',
      capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
      inheritsParentContext: false,
      start: async () => { throw new Error('unreachable') },
    })
    await expect(ctx.plugin(tool, { provider: 'no-depth' }))
      .rejects.toThrow(/provider-managed/)
  })

  it("'provider-managed' omits the cap so a capability-less provider mounts and starts", async () => {
    const requests: SubagentStartRequest[] = []
    const ctx = await projectedContext()
    await mountWorkingDirectoryFixture(ctx)
    await ctx.plugin(SubagentRuntime)
    ctx.subagents.registerProvider({
      name: 'external',
      capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
      inheritsParentContext: false,
      start: async (request) => {
        requests.push(request)
        return {
          id: brandString<SessionId>('external-child'),
          result: Promise.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' as const }),
          dispose: async () => {},
        }
      },
    })
    await ctx.plugin(tool, { provider: 'external', maxDepth: 'provider-managed' })
    await callSubagent(ctx, { description: 'd', prompt: 'p' })
    expect(requests[0]?.maxDepth).toBeUndefined()
  })
})

function admittedMessages(assembly: import('@deepseek-ai/dsh-system-prompt').PromptAssembly) {
  return assembly.systemUpdates(false).map(update => update.message)
}
