import { afterEach, describe, expect, it, vi } from 'vitest'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { DeepSeekAuthCandidate } from '@deepseek-ai/dsh-deepseek-auth'
import { WebError } from '@deepseek-ai/dsh-web'
import { customGuidance } from './guidance.ts'
import {
  dispatchDeepSeekWeb, hasDeepSeekWebCredential, isDeepSeekWebAuthReady, type DeepSeekWebAuthSource,
} from '../src/transport.ts'
const API_BASE = 'https://api.deepseek.test/v1/tools'
const SECOND_BASE = 'https://second.deepseek.test/v1/tools'
const KEY_REF = credentialRef('TEST_KEY')
/** The presence check and the read of one referenced key. */
interface KeyRead {
  configured: () => Promise<boolean>
  resolve: () => Promise<string | undefined>
}
/** A referenced key whose presence check and read are the given functions. */
function keyRef(resolve: () => Promise<string | undefined>, configured: () => Promise<boolean> = async () => true): KeyRead {
  return { configured, resolve }
}
/**
 * An API-key candidate bound to the Search endpoint under {@link API_BASE}, as `ctx.deepseekAuth` binds one: it
 * releases the read key as a bearer token and releases nothing without a key.
 */
function keySource(key: KeyRead = keyRef(async () => 'ds-key')): DeepSeekAuthCandidate {
  const endpoint = `${API_BASE}/search`
  return {
    kind: 'api-key', endpoint, reference: KEY_REF, configured: key.configured,
    resolve: async () => {
      const value = await key.resolve()
      if (value === undefined) return undefined
      return { kind: 'api-key', endpoint, reference: KEY_REF, headers: { authorization: `Bearer ${value}` } }
    },
  }
}
/**
 * A second API-key candidate bound to the Search endpoint under {@link SECOND_BASE}, releasing `resolveKey(endpoint)` as
 * a bearer token; an empty key releases nothing.
 */
function secondSource(resolveKey: (endpoint: string) => Promise<string | undefined>): DeepSeekAuthCandidate {
  const endpoint = `${SECOND_BASE}/search`
  const release = async () => {
    const key = await resolveKey(endpoint)
    if (key === undefined || key.length === 0) return undefined
    return { kind: 'api-key' as const, endpoint, headers: { authorization: `Bearer ${key}` } }
  }
  return { kind: 'api-key', endpoint, configured: async () => (await release()) !== undefined, resolve: release }
}
const misconfigured: DeepSeekWebAuthSource = { kind: 'misconfigured', message: 'route settings do not resolve' }
/** Search once with the given sources, in order. */
function search(
  sources: readonly DeepSeekWebAuthSource[], signal?: AbortSignal,
  extra: { recordRequest?: (endpoint: string) => void; missingCredentialMessage?: string } = {},
) {
  const { recordRequest, missingCredentialMessage } = extra
  return dispatchDeepSeekWeb({ sources, ...missingCredentialMessage === undefined ? {} : { missingCredentialMessage } }, {
    body: { query: 'q' }, decode: value => value,
    ...recordRequest === undefined ? {} : { recordRequest },
    guidance: customGuidance('search'),
  }, signal)
}
function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init })
}
async function rejectedWebError(operation: Promise<unknown>): Promise<WebError> {
  try { await operation } catch (error) { if (error instanceof WebError) return error; throw error }
  throw new Error('expected request to reject')
}
/** Stub fetch and read back the endpoint and headers of each call. */
function captureFetch(response: () => Response = () => jsonResponse({})) {
  // The provider always passes the endpoint as a string.
  const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => response())
  vi.stubGlobal('fetch', fetchMock)
  return {
    fetchMock,
    sent: () => fetchMock.mock.calls.map(([url, init]) => ({ url, headers: (init?.headers ?? {}) as Record<string, string> })),
  }
}
afterEach(() => vi.unstubAllGlobals())

describe('DeepSeek web credential order', () => {
  it('sends only the first source to its own base, without reading the next', async () => {
    const { sent } = captureFetch()
    const resolveSecond = vi.fn(async (_endpoint: string) => 'second-key')
    const resolve = vi.fn(async () => 'resolved-key')
    await search([secondSource(resolveSecond), keySource(keyRef(resolve))])
    const [request] = sent()
    expect(sent()).toHaveLength(1)
    expect(request?.url).toBe(`${SECOND_BASE}/search`)
    expect(resolveSecond).toHaveBeenCalledExactlyOnceWith(request?.url)
    expect(resolve).not.toHaveBeenCalled()
    expect(request?.headers).toMatchObject({ authorization: 'Bearer second-key' })
  })

  it('sends only the key to its own base when the key comes first, without reading the second source', async () => {
    const { sent } = captureFetch()
    const resolveSecond = vi.fn(async () => 'second-key')
    const resolve = vi.fn(async () => 'resolved-key')
    const configured = vi.fn(async () => true)
    await search([keySource(keyRef(resolve, configured)), secondSource(resolveSecond)])
    const [request] = sent()
    expect(sent()).toHaveLength(1)
    expect(request?.url).toBe(`${API_BASE}/search`)
    expect(request?.headers).toMatchObject({ authorization: 'Bearer resolved-key' })
    expect(resolve).toHaveBeenCalledOnce()
    expect(configured).not.toHaveBeenCalled()
    expect(resolveSecond).not.toHaveBeenCalled()
  })

  it('sends the second source when the key first in order is absent', async () => {
    const { sent } = captureFetch()
    await search([keySource(keyRef(async () => undefined)), secondSource(async () => 'second-key')])
    expect(sent().map(row => [row.url, row.headers.authorization]))
      .toEqual([[`${SECOND_BASE}/search`, 'Bearer second-key']])
  })

  it.each([undefined, ''])('sends the key to its own base when the source first in order resolves %j', async (key) => {
    const { sent } = captureFetch()
    await search([secondSource(async () => key), keySource()])
    expect(sent().map(row => [row.url, row.headers.authorization]))
      .toEqual([[`${API_BASE}/search`, 'Bearer ds-key']])
  })

  it.each<[string, readonly DeepSeekWebAuthSource[]]>([
    ['no sources', []],
    ['two missing keys', [keySource(keyRef(async () => undefined)), secondSource(async () => undefined)]],
  ])('fails with the caller diagnostic and sends nothing for %s', async (_label, sources) => {
    const { fetchMock } = captureFetch()
    await expect(search(sources, undefined, { missingCredentialMessage: 'no credential for this search' }))
      .rejects.toMatchObject({ code: 'WEB_PROVIDER_CREDENTIAL_MISSING', message: 'no credential for this search' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('names no credential without a caller diagnostic', async () => {
    captureFetch()
    await expect(search([])).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CREDENTIAL_MISSING', message: 'DeepSeek web access has no credential to send',
    })
  })

  it('sends an earlier present source without reaching a misconfigured one', async () => {
    const { sent } = captureFetch()
    await search([secondSource(async () => 'second-key'), misconfigured])
    expect(sent().map(row => row.url)).toEqual([`${SECOND_BASE}/search`])
  })

  it.each<[string, readonly DeepSeekWebAuthSource[]]>([
    ['first', [misconfigured, keySource()]],
    ['after an absent source', [secondSource(async () => undefined), misconfigured, keySource()]],
  ])('fails with WEB_PROVIDER_MISCONFIGURED when a misconfigured source is reached %s', async (_label, sources) => {
    const { fetchMock } = captureFetch()
    await expect(search(sources)).rejects.toMatchObject({ code: 'WEB_PROVIDER_MISCONFIGURED', message: 'route settings do not resolve' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps a read failure to WEB_PROVIDER_ERROR without reading the next source', async () => {
    const { fetchMock } = captureFetch()
    const resolve = vi.fn(async () => 'resolved-key')
    await expect(search([secondSource(() => Promise.reject(new Error('storage failed'))), keySource(keyRef(resolve))]))
      .rejects.toThrow(expect.objectContaining({
        code: 'WEB_PROVIDER_ERROR',
        message: 'DeepSeek web credential resolution failed: Error: storage failed',
      }))
    expect(resolve).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([undefined, new AbortController().signal])('keeps a key read failure as the cause without reading the next source (signal %#)', async (signal) => {
    const { fetchMock } = captureFetch()
    const failure = new WebError('malformed key', 'WEB_PROVIDER_MISCONFIGURED')
    const resolveSecond = vi.fn(async () => 'second-key')
    const error = await rejectedWebError(search([keySource(keyRef(() => Promise.reject(failure))), secondSource(resolveSecond)], signal))
    expect(error).toMatchObject({ code: 'WEB_PROVIDER_ERROR', message: `DeepSeek web credential resolution failed: ${String(failure)}` })
    expect(error.cause).toBe(failure)
    expect(resolveSecond).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('DeepSeek web credential availability and readiness', () => {
  it.each<[boolean, readonly DeepSeekWebAuthSource[]]>([
    [false, []],
    [true, [keySource(keyRef(async () => undefined, async () => false))]],
    [true, [keySource()]],
    [true, [keySource(keyRef(async () => undefined))]],
    [true, [secondSource(async () => undefined)]],
    [true, [misconfigured]],
  ])('reports a source to try as %s without reading credentials', (expected, sources) => {
    expect(hasDeepSeekWebCredential({ sources })).toBe(expected)
  })

  it('checks a key for presence without reading it, then asks the next source for its endpoint', async () => {
    const { fetchMock } = captureFetch()
    const resolve = vi.fn(async () => 'resolved-key')
    const configured = vi.fn(async () => false)
    const resolveSecond = vi.fn(async (_endpoint: string) => 'second-key')
    expect(await isDeepSeekWebAuthReady({ sources: [keySource(keyRef(resolve, configured)), secondSource(resolveSecond)] })).toBe(true)
    expect(configured).toHaveBeenCalledOnce()
    expect(resolve).not.toHaveBeenCalled()
    expect(resolveSecond).toHaveBeenCalledExactlyOnceWith(`${SECOND_BASE}/search`)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each<[string, readonly DeepSeekWebAuthSource[], boolean]>([
    ['no sources', [], false],
    ['an unconfigured referenced key', [keySource(keyRef(async () => undefined, async () => false))], false],
    ['a configured referenced key', [keySource()], true],
    ['a configured key before another source', [keySource(keyRef(async () => undefined)), secondSource(async () => undefined)], true],
    ['no credential', [secondSource(async () => ''), keySource(keyRef(async () => undefined, async () => false))], false],
  ])('answers for %s', async (_label, sources, expected) => {
    expect(await isDeepSeekWebAuthReady({ sources })).toBe(expected)
  })

  it.each<[string, DeepSeekWebAuthSource]>([
    ['a misconfigured source', misconfigured],
    ['an unreadable second source', secondSource(() => Promise.reject(new Error('key unreadable')))],
    ['an unreadable credential store', keySource(keyRef(async () => 'key', () => Promise.reject(new Error('store locked'))))],
  ])('answers false at %s without reading later sources', async (_label, source) => {
    const resolveSecond = vi.fn(async () => 'second-key')
    expect(await isDeepSeekWebAuthReady({ sources: [source, secondSource(resolveSecond)] })).toBe(false)
    expect(resolveSecond).not.toHaveBeenCalled()
  })
})

describe('DeepSeek web authentication failures', () => {
  it.each([401, 429])('sends one request and tries no later source when the key gets HTTP %i', async (status) => {
    const { fetchMock } = captureFetch(() => jsonResponse({}, { status }))
    const resolveSecond = vi.fn(async () => 'second-key')
    await expect(search([keySource(), secondSource(resolveSecond)])).rejects.toThrow(`HTTP ${status}`)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(resolveSecond).not.toHaveBeenCalled()
  })

  it('keeps endpoint guidance for a 401 on an API key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'invalid key' }, { status: 401 })))
    const error = await rejectedWebError(search([keySource()]))
    expect(error.message).toContain('DeepSeek API error (HTTP 401): invalid key')
    expect(error.message).toContain('If that endpoint is not intended')
  })

  it('reports cancellation during an API-key 401 body read', async () => {
    const controller = new AbortController()
    const response = jsonResponse({}, { status: 401 })
    vi.spyOn(response, 'json').mockImplementation(async (): Promise<unknown> => {
      controller.abort(new Error('caller stopped'))
      throw new DOMException('The operation was aborted.', 'AbortError')
    })
    vi.stubGlobal('fetch', vi.fn(async () => response))
    const error = await rejectedWebError(search([secondSource(async () => undefined), keySource()], controller.signal))
    expect(error.code).toBe('WEB_ABORTED')
  })

  it('maps a synchronous resolver throw to WEB_PROVIDER_ERROR', async () => {
    const { fetchMock } = captureFetch()
    await expect(search([secondSource(() => { throw new Error('credential service threw') })]))
      .rejects.toThrow(expect.objectContaining({
        code: 'WEB_PROVIDER_ERROR',
        message: 'DeepSeek web credential resolution failed: Error: credential service threw',
      }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports cancellation before a missing credential when no source exists', async () => {
    const { fetchMock } = captureFetch()
    await expect(search([], AbortSignal.abort(new Error('caller stopped'))))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('starts neither resolver for a pre-aborted call', async () => {
    const resolveSecond = vi.fn(async () => 'second-key')
    const resolve = vi.fn(async () => 'resolved-key')
    await expect(search([secondSource(resolveSecond), keySource(keyRef(resolve))], AbortSignal.abort(new Error('caller stopped'))))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
    expect(resolveSecond).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })

  it('does not start the next resolution after cancellation during an earlier one', async () => {
    const controller = new AbortController()
    const resolve = vi.fn(() => Promise.reject(new Error('must not run')))
    await expect(search([
      secondSource(async () => { controller.abort(new Error('caller stopped')); return undefined }), keySource(keyRef(resolve)),
    ], controller.signal)).rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
    expect(resolve).not.toHaveBeenCalled()
  })

  it('reports the cancellation when a credential read cancels its caller and then fails', async () => {
    const { fetchMock } = captureFetch()
    const controller = new AbortController()
    const source = secondSource(() => {
      controller.abort(new Error('caller stopped'))
      return Promise.reject(new Error('read failed after the cancellation'))
    })
    await expect(search([source], controller.signal)).rejects.toMatchObject({ code: 'WEB_ABORTED' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('aborts while a resolver remains pending', async () => {
    const { fetchMock } = captureFetch()
    const controller = new AbortController()
    const pending = search([secondSource(() => new Promise<string>(() => {}))], controller.signal)
    controller.abort(new Error('deadline'))
    await expect(pending).rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('DeepSeek web cancellation and failures', () => {
  it('does not start credential resolution or dispatch for a pre-aborted call', async () => {
    const resolve = vi.fn(async () => 'late-key')
    const recordRequest = vi.fn()
    const { fetchMock } = captureFetch()
    await expect(search([keySource(keyRef(resolve))], AbortSignal.abort(new Error('caller stopped')), { recordRequest }))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
    expect(resolve).not.toHaveBeenCalled()
    expect(recordRequest).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('aborts while an uncooperative credential resolver remains pending', async () => {
    const resolve = vi.fn(() => new Promise<string>(() => {}))
    const recordRequest = vi.fn()
    const { fetchMock } = captureFetch()
    const controller = new AbortController()
    const pending = search([keySource(keyRef(resolve))], controller.signal, { recordRequest })
    controller.abort(new Error('deadline'))
    await expect(pending).rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
    expect(resolve).toHaveBeenCalledOnce()
    expect(recordRequest).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('resolves credentials under an active cancellation signal', async () => {
    const { sent } = captureFetch(() => jsonResponse({ truncated: false }))
    await expect(search([keySource(keyRef(async () => 'resolved-key'))], new AbortController().signal))
      .resolves.toMatchObject({ truncated: false })
    expect(sent()[0]?.headers.authorization).toBe('Bearer resolved-key')
  })

  it('maps a credential resolver rejection under an active signal to WEB_PROVIDER_ERROR', async () => {
    await expect(search([keySource(keyRef(() => Promise.reject(new Error('credential backend failed'))))], new AbortController().signal))
      .rejects.toThrow(expect.objectContaining({
        code: 'WEB_PROVIDER_ERROR',
        message: 'DeepSeek web credential resolution failed: Error: credential backend failed',
      }))
  })

  it('maps a non-Error credential rejection under an active signal to WEB_PROVIDER_ERROR with the value as its cause', async () => {
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the non-Error arm is the case under test.
    const rejectString = () => Promise.reject('backend down')
    const error = await rejectedWebError(search([keySource(keyRef(rejectString))], new AbortController().signal))
    expect(error).toMatchObject({ code: 'WEB_PROVIDER_ERROR', message: 'DeepSeek web credential resolution failed: Error: backend down' })
    expect(error.cause).toMatchObject({ cause: 'backend down' })
  })

  it('observes cancellation triggered synchronously by credential resolution', async () => {
    const controller = new AbortController()
    const { fetchMock } = captureFetch()
    await expect(search([keySource(keyRef(() => {
      controller.abort(new Error('resolver cancelled caller'))
      return Promise.resolve('unused-key')
    }))], controller.signal)).rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps an HTTP error to WEB_PROVIDER_ERROR with the provider message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: { message: 'rate limited' } }, { status: 429 })))
    await expect(search([keySource()]))
      .rejects.toThrow(expect.objectContaining({
        code: 'WEB_PROVIDER_ERROR',
        message: 'DeepSeek API error (HTTP 429): rate limited\n\n'
          + 'The web request used endpoint "https://api.deepseek.test/v1/tools/search". '
          + 'Search sends the API key under web-deepseek-api.searchApiKeyEnv to web-deepseek-api.searchBaseURL. If that '
          + 'endpoint is not intended, guide the user to correct web-deepseek-api.searchBaseURL and '
          + 'web-deepseek-api.searchApiKeyEnv, or to remove both so Search uses the DeepSeek credential of the conversation. '
          + 'Only the user should choose or change the endpoint.',
      }))
  })

  it('handles a string-form error body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'bad request' }, { status: 400 })))
    const error = await rejectedWebError(search([keySource()]))
    expect(error.message).toContain('DeepSeek API error (HTTP 400): bad request')
  })

  it('keeps a status-line message when the error body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('upstream error', { status: 503 })))
    const error = await rejectedWebError(search([keySource()]))
    expect(error.message).toContain('DeepSeek API error (HTTP 503)')
  })

  it('keeps the status-line message when the JSON error body carries no detail', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, { status: 500 })))
    const error = await rejectedWebError(search([keySource()]))
    expect(error.message).toContain('DeepSeek API error (HTTP 500)')
  })

  it('maps an abort to WEB_ABORTED', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new DOMException('aborted', 'AbortError'))))
    await expect(search([keySource()]))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
  })

  it('maps a custom abort reason to WEB_ABORTED', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => { reject(new Error('custom abort reason')) }, { once: true })
      })))
    const pending = search([keySource()], controller.signal)
    controller.abort(new Error('timeout reason'))
    await expect(pending).rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
  })

  it('maps an unparseable success body to WEB_PROVIDER_ERROR', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not json', { status: 200 })))
    await expect(search([keySource()]))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_PROVIDER_ERROR' }))
  })

  it('surfaces an abort during success-body parse as WEB_ABORTED', async () => {
    const body = new Response('', { status: 200 })
    vi.spyOn(body, 'json').mockRejectedValue(new DOMException('aborted', 'AbortError'))
    vi.stubGlobal('fetch', vi.fn(async () => body))
    await expect(search([keySource()]))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
  })

  it('surfaces an abort during error-body parse as WEB_ABORTED', async () => {
    const body = new Response('', { status: 500 })
    vi.spyOn(body, 'json').mockRejectedValue(new DOMException('aborted', 'AbortError'))
    vi.stubGlobal('fetch', vi.fn(async () => body))
    await expect(search([keySource()]))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_ABORTED' }))
  })

  it('maps a network failure to WEB_PROVIDER_ERROR', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('connection refused'))))
    const error = await rejectedWebError(search([keySource()]))
    expect(error.code).toBe('WEB_PROVIDER_ERROR')
    expect(error.message).toContain('The web request used endpoint "https://api.deepseek.test/v1/tools/search".')
  })
})
