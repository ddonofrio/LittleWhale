/** Which kinds a request can authenticate with, and where each one is sent. */
import { afterEach, describe, expect, it } from 'vitest'
import { DeepSeekAuthError } from '@deepseek-ai/dsh-deepseek-auth'
import { disposeMounted, mount, request, summary } from './harness.ts'

const OFFICIAL = 'https://api.deepseek.com/v1/tools/search'
const ROUTE = 'https://route.deepseek.test/anthropic'

afterEach(disposeMounted)

describe('billing order', () => {
  it.each([
    ['api-key', undefined],
    ['api-key', 'deepseek-official'],
    ['auto', 'deepseek-official'],
    ['auto', 'moonshotai'],
    ['auto', undefined],
    [undefined, undefined],
  ] as const)('tries the API key for %j billing on route %j', async (billing, route) => {
    const ctx = await mount()
    ctx.effect(() => ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => ({ baseURL: ROUTE })))
    const entries = ctx.deepseekAuth.candidates(request({ ...billing === undefined ? {} : { billing }, route }))
    expect(entries.map(entry => entry.kind)).toEqual(['api-key'])
  })

  it('never offers a kind the destination does not accept', async () => {
    const ctx = await mount()
    expect(summary(ctx.deepseekAuth.candidates(request({ destination: { path: '/v1/tools/asr' } }))))
      .toEqual(['api-key https://api.deepseek.com/v1/tools/asr'])
    expect(ctx.deepseekAuth.candidates(request({ accepts: [] }))).toEqual([])
  })

  it('names the kind a route bills by the id its plugin connected, for as long as that plugin stays mounted', async () => {
    const ctx = await mount()
    const kinds = () => ['gateway', 'deepseek-official', undefined].map(route => ctx.deepseekAuth.routeKind(route))
    expect(kinds()).toEqual([undefined, undefined, undefined])
    const route = await ctx.plugin({ name: 'gateway-route', inject: ['deepseekAuth'], apply: (scope: typeof ctx) => {
      scope.effect(() => scope.deepseekAuth.connect('api-key', 'gateway', () => ({ baseURL: ROUTE })))
    } })
    expect(kinds()).toEqual(['api-key', undefined, undefined])
    await route.dispose()
    expect(kinds()).toEqual([undefined, undefined, undefined])
  })
})

describe('connections', () => {
  it('sends the API key to the origin of the deployment its model route plugin connected', async () => {
    const ctx = await mount()
    ctx.effect(() => ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => ({ baseURL: ROUTE })))
    expect(summary(ctx.deepseekAuth.candidates(request()))).toEqual(['api-key https://route.deepseek.test/v1/tools/search'])
  })

  it('reads the connected settings for each request', async () => {
    const ctx = await mount()
    let baseURL = ROUTE
    ctx.effect(() => ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => ({ baseURL })))
    baseURL = 'https://next.deepseek.test/anthropic'
    expect(summary(ctx.deepseekAuth.candidates(request({ billing: 'api-key' })))).toEqual(['api-key https://next.deepseek.test/v1/tools/search'])
  })

  it('removes a connection with the plugin that made it', async () => {
    const ctx = await mount()
    const plugin = await ctx.plugin({ name: 'route', inject: ['deepseekAuth'], apply: (scope: typeof ctx) => {
      scope.effect(() => scope.deepseekAuth.connect('api-key', 'deepseek-official', () => ({ baseURL: ROUTE })))
    } })
    expect(summary(ctx.deepseekAuth.candidates(request({ billing: 'api-key' })))).toEqual(['api-key https://route.deepseek.test/v1/tools/search'])
    await plugin.dispose()
    expect(summary(ctx.deepseekAuth.candidates(request({ billing: 'api-key' })))).toEqual([`api-key ${OFFICIAL}`])
  })

  it('refuses a second connection of one kind', async () => {
    const ctx = await mount()
    ctx.effect(() => ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => ({ baseURL: ROUTE })))
    expect(() => ctx.deepseekAuth.connect('api-key', 'another-route', () => ({ baseURL: ROUTE })))
      .toThrow(expect.objectContaining({ constructor: DeepSeekAuthError, code: 'DUPLICATE_CONNECTION' }))
  })

  it('prefers the connection a request carries over the connected one', async () => {
    const ctx = await mount()
    ctx.effect(() => ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => ({ baseURL: ROUTE })))
    const own = { 'api-key': { baseURL: 'https://own.deepseek.test/api/v1/tools' } }
    expect(summary(ctx.deepseekAuth.candidates(request({ billing: 'api-key', connections: own })))).toEqual(['api-key https://own.deepseek.test/v1/tools/search'])
  })

  it('marks the key unresolved when its connected settings do not resolve', async () => {
    const ctx = await mount()
    const failure = new Error('settings do not resolve')
    ctx.effect(() => ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => { throw failure }))
    expect(ctx.deepseekAuth.candidates(request())).toEqual([{ kind: 'api-key', unresolved: 'connection', error: failure }])
  })

  it('marks the key unresolved when its connection names no URL', async () => {
    const ctx = await mount()
    ctx.effect(() => ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => ({ baseURL: 'not a url' })))
    expect(ctx.deepseekAuth.candidates(request())).toMatchObject([{ kind: 'api-key', unresolved: 'connection' }])
  })
})
