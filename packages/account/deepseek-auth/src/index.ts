/**
 * DeepSeek request authentication (`ctx.deepseekAuth`). DeepSeek APIs authenticate with the API key. A consumer names
 * the kinds its API accepts and the billing its settings choose; this service binds the key to the deployment it
 * belongs to and releases the request headers. Model route plugins connect the deployment their settings name;
 * without a connection the API key is `DEEPSEEK_API_KEY` at the official API.
 *
 * ```ts
 * const authorization = await ctx.deepseekAuth.authorize({
 *   consumer: name, accepts: ['api-key'], route, destination: { path: '/v1/tools/search' },
 * }, signal)
 * ```
 *
 * @module @deepseek-ai/dsh-deepseek-auth
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { credentialRef, credentialRefConfigured, normalizeApiKey, resolveCredentialRef } from '@deepseek-ai/dsh-credentials'
import type { ApiKeyRejection } from '@deepseek-ai/dsh-credentials'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {
  DeepSeekAuthCandidate, DeepSeekAuthConnection, DeepSeekAuthKind, DeepSeekAuthRequest, DeepSeekAuthUnresolved,
  DeepSeekAuthorization,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { deepseekAuth: DeepSeekAuth }
}

/** Base URL of the official DeepSeek API, where `DEEPSEEK_API_KEY` is sent without a connected API-key route. */
const OFFICIAL_BASE_URL = 'https://api.deepseek.com'

/** Credential reference of the official DeepSeek API key. */
const DEEPSEEK_API_KEY = credentialRef('DEEPSEEK_API_KEY')

/** Failure codes of {@link DeepSeekAuthError}. */
export type DeepSeekAuthErrorCode =
  /** A second connection of one kind; one model route plugin owns each kind's deployment. */
  | 'DUPLICATE_CONNECTION'
  /** The configured API key is blank or cannot travel in an HTTP header. */
  | 'INVALID_CREDENTIAL'
  /** The connection of the kind an operation reached does not resolve. */
  | 'UNRESOLVED_CONNECTION'

/** A DeepSeek authentication failure; `message` never contains a credential. */
export class DeepSeekAuthError extends HarnessError {
  declare readonly code: DeepSeekAuthErrorCode

  /**
   * @param message - what failed and what to change.
   * @param code - the failure class.
   * @param options - the underlying failure.
   */
  constructor(message: string, code: DeepSeekAuthErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    // Consumers quote this name in their own diagnostics, so it does not follow a bundler's class renaming.
    this.name = 'DeepSeekAuthError'
  }
}

/**
 * The diagnostic for a configured API key that cannot be sent. The key never enters the text: `reference` names where to
 * fix it. The Models page is named as the writer it usually is, not as the only one, because the same value can arrive
 * from a hand-edited `.env` or a shell export in a composition that mounts no credentials service.
 * @param reason - why the key cannot be sent.
 * @param owner - settings namespace or plugin name prefixed to the text.
 * @param reference - the credential reference the key was read under.
 * @returns the message of the `INVALID_CREDENTIAL` failure.
 */
function unusableKey(reason: ApiKeyRejection, owner: string, reference: string): string {
  const defect: Record<ApiKeyRejection, string> = {
    empty: `is blank; set ${reference} to the raw key (the web Models page writes it) or export it in the launching`
      + ' environment',
    illegalCharacters: `contains characters no HTTP header can carry; set ${reference} to the raw key alone (the web Models`
      + ' page writes it)',
  }
  return `${owner}: the API key resolved from ${reference} ${defect[reason]}`
}

/** `ctx.deepseekAuth`: the DeepSeek API key behind one request-authorization operation. */
export class DeepSeekAuth extends Service {
  private readonly connections = new Map<DeepSeekAuthKind, { route: string; connection: () => DeepSeekAuthConnection }>()

  /** @param ctx - Host context; the credentials service is read when mounted. */
  constructor(ctx: Context) {
    super(ctx, 'deepseekAuth')
  }

  /**
   * Connect the deployment a model route plugin's settings name for one kind. Call it from within `ctx.effect()`.
   * @param kind - the kind the plugin's route bills.
   * @param route - provider route the plugin registers; {@link routeKind} answers `kind` for it while connected.
   * @param connection - reads the plugin's current settings; a throw marks the kind unresolved for that operation.
   * @returns the disposer removing the connection.
   * @throws {DeepSeekAuthError} code `DUPLICATE_CONNECTION` when the kind is already connected.
   */
  connect(kind: DeepSeekAuthKind, route: string, connection: () => DeepSeekAuthConnection): () => void {
    if (this.connections.has(kind)) {
      throw new DeepSeekAuthError(`deepseek-auth: the ${kind} deployment is already connected`, 'DUPLICATE_CONNECTION')
    }
    this.connections.set(kind, { route, connection })
    return () => { this.connections.delete(kind) }
  }

  /**
   * The kind that bills a conversation on one model route.
   * @param route - provider route of a model request; undefined names none.
   * @returns the kind connected under that route, or undefined for a route no plugin connected.
   */
  routeKind(route: string | undefined): DeepSeekAuthKind | undefined {
    for (const [kind, connected] of this.connections) {
      if (connected.route === route) return kind
    }
    return undefined
  }

  /**
   * The kinds one request can authenticate with, in the order its billing tries them, each bound to its destination.
   * Nothing is read from a credential store.
   * @param request - the request.
   * @returns candidates and unresolved kinds, first preferred; empty when the destination accepts no kind the
   *   billing allows or no allowed kind serves an absolute destination.
   */
  candidates(request: DeepSeekAuthRequest): (DeepSeekAuthCandidate | DeepSeekAuthUnresolved)[] {
    return this.order(request).filter(kind => request.accepts.includes(kind)).flatMap(kind => this.candidate(kind, request))
  }

  /**
   * Release the credential of the first candidate that has one. A later candidate is not read once an earlier one
   * has a credential, fails to read, or does not resolve.
   * @param request - the request.
   * @param signal - cancellation for the lookups.
   * @returns the authorization, or undefined when no candidate has a credential.
   * @throws {DeepSeekAuthError} code `UNRESOLVED_CONNECTION` at an unresolved kind, `INVALID_CREDENTIAL` for an
   *   unusable API key; store failures propagate.
   */
  async authorize(request: DeepSeekAuthRequest, signal?: AbortSignal): Promise<DeepSeekAuthorization | undefined> {
    for (const candidate of this.candidates(request)) {
      if ('unresolved' in candidate) {
        throw new DeepSeekAuthError(
          `deepseek-auth: the ${candidate.kind} ${candidate.unresolved} does not resolve: ${String(candidate.error)}`,
          'UNRESOLVED_CONNECTION', { cause: candidate.error },
        )
      }
      const authorization = await candidate.resolve(signal)
      if (authorization !== undefined) return authorization
    }
    return undefined
  }

  /** The kinds the billing tries, in order, before the destination's accepted kinds narrow them. */
  private order(request: DeepSeekAuthRequest): DeepSeekAuthKind[] {
    const billing = request.billing ?? 'auto'
    return billing === 'auto' ? ['api-key'] : [billing]
  }

  /** Bind one kind to the request's destination; empty when the kind does not serve an absolute destination. */
  private candidate(kind: DeepSeekAuthKind, request: DeepSeekAuthRequest): (DeepSeekAuthCandidate | DeepSeekAuthUnresolved)[] {
    let connection: DeepSeekAuthConnection
    try { connection = request.connections?.[kind] ?? this.connections.get(kind)?.connection() ?? { baseURL: OFFICIAL_BASE_URL } }
    catch (error: unknown) { return [{ kind, unresolved: 'connection', error }] }
    let endpoint: string
    try {
      const deployment = new URL(connection.baseURL)
      if ('path' in request.destination) endpoint = `${deployment.origin}${request.destination.path}`
      else {
        const destination = new URL(request.destination.url)
        if (destination.origin !== deployment.origin || destination.username !== '' || destination.password !== '') return []
        endpoint = request.destination.url
      }
    } catch (error: unknown) { return [{ kind, unresolved: 'connection', error }] }
    return [this.apiKey(connection, endpoint, request)]
  }

  /** The API key read under the connection's reference, sent in the headers the request names. */
  private apiKey(connection: DeepSeekAuthConnection, endpoint: string, request: DeepSeekAuthRequest): DeepSeekAuthCandidate {
    const { ctx } = this
    const reference = connection.reference ?? DEEPSEEK_API_KEY
    const owner = connection.owner ?? request.consumer
    return {
      kind: 'api-key', endpoint, reference,
      configured: () => credentialRefConfigured(ctx, reference),
      resolve: async (signal) => {
        signal?.throwIfAborted()
        const raw = await resolveCredentialRef(ctx, reference)
        if (raw === undefined) return undefined
        const checked = normalizeApiKey(raw)
        if (!checked.ok) throw new DeepSeekAuthError(unusableKey(checked.reason, owner, reference), 'INVALID_CREDENTIAL')
        const headers: Record<string, string> = {}
        for (const header of request.apiKeyHeaders ?? ['authorization']) {
          headers[header] = header === 'authorization' ? `Bearer ${checked.value}` : checked.value
        }
        return { kind: 'api-key', endpoint, reference, headers }
      },
    }
  }
}

export default DeepSeekAuth
