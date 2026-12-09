import axios, { AxiosHeaders, type AxiosError, type InternalAxiosRequestConfig } from 'axios'
import toast from 'react-hot-toast'
import { config, isDevMode } from '../config'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { accountDeletionEvidence } from '../utils/accountDeletionSignals'
import { removeAccountEntries } from '../utils/accountStorage'
import { getPageOwnerId, isPageClosed } from '../utils/pageSession'

/**
 * Axios instance configured with the API base URL. Every authenticated request
 * goes through it, so the request gate below checks it.
 */
export const api = axios.create({
  baseURL: config.apiUrl,
  headers: {
    'X-Request-Source': 'web',  // Identifies requests from the web UI for source tracking
  },
})

/**
 * Axios instance for unauthenticated public endpoints (GET /public/{type}/{token}).
 *
 * Deliberately has NO auth interceptor: the shared `api` instance attaches an
 * provider token on every request, which rejected with `login_required` for a
 * logged-out visitor — so a public share page (built for logged-out visitors)
 * could never fetch through `api`. This instance just carries the base URL and
 * source header. The authed clone endpoint (POST .../save) still uses `api`,
 * since it requires a token.
 */
export const publicApi = axios.create({
  baseURL: config.apiUrl,
  headers: {
    'X-Request-Source': 'web',
  },
})

/**
 * HTTP statuses that the response interceptor below already toasts on.
 * Callers (notably AI-suggestion hooks surfacing errors via toast) should
 * short-circuit for these to avoid double-toasting. Keep in sync with the
 * interceptor branches below.
 */
export const GLOBALLY_TOASTED_STATUSES = [402, 429] as const

/**
 * The request gate refused to send a request or to deliver its response:
 * the page has closed, nothing is registered to supply a token, or the token
 * belongs to an account other than the page owner. Not a network failure.
 */
export class RequestRefusedError extends Error {
  constructor(reason: string) {
    super(`Request refused: ${reason}`)
    this.name = 'RequestRefusedError'
  }
}

/**
 * Token getter function type - provided by the Clerk context. clerk-js serves
 * a cached ~60s session token and refreshes it in the background; `skipCache`
 * forces a fresh mint (used on the one 401 retry). Resolves null when there is
 * no active session.
 */
type GetAccessTokenFn = (options?: { skipCache?: boolean }) => Promise<string | null>

interface AuthRegistration {
  getAccessToken: GetAccessTokenFn
  onAccountDeleted: (senderUserId: string | null) => void
  getActiveUserId: () => string | null
  /** Shared by concurrent 401s of this registration only, so an old refresh cannot clear a new one. */
  refreshPromise: Promise<string | null> | null
  /** Terminal teardown runs once per deleted identity (the token `sub`) and registration. */
  handledSubjects: Set<string | null>
}

let registration: AuthRegistration | null = null

/**
 * Extract the `sub` (Clerk user id) from a session JWT — for request/response
 * correlation only, NOT verification (the backend verifies). Returns null on any
 * malformed/opaque token so the cross-account guard can fail closed.
 */
function jwtSubject(token: string): string | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const pad = base64.length % 4
    const claims = JSON.parse(atob(pad ? base64 + '='.repeat(4 - pad) : base64)) as { sub?: unknown }
    return typeof claims.sub === 'string' ? claims.sub : null
  } catch {
    return null
  }
}

/** Real requests carry AxiosHeaders, whose delete ignores case; handler tests pass plain objects. */
function removeAuthorization(headers: InternalAxiosRequestConfig['headers'] | Record<string, unknown> | undefined): void {
  if (!headers) return
  if (headers instanceof AxiosHeaders) {
    headers.delete('Authorization')
    return
  }
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === 'authorization') delete (headers as Record<string, unknown>)[name]
  }
}

/** The account whose token the request carried, which the request gate stamps on it. */
function senderOf(error: AxiosError): string | null {
  return (error.config as { _senderUserId?: string | null } | undefined)?._senderUserId ?? null
}

/** Match the stable error code, not the human-readable detail. */
function errorCodeOf(error: AxiosError): string | undefined {
  return (error.response?.data as { error_code?: string } | undefined)?.error_code
}

/** The sender of an `account_deleted` response, or null when the response is not one or has no known sender. */
function accountDeletedSender(error: AxiosError): string | null {
  return errorCodeOf(error) === 'account_deleted' ? senderOf(error) : null
}

export interface PolicyVersions {
  privacy_policy_version: string
  terms_of_service_version: string
}

// The request gate. Installed once for the life of the document and never
// ejected: Axios keeps running a response handler after its interceptor is
// ejected, so a retry it issues must still meet these checks.
api.interceptors.request.use(
  async (requestConfig: InternalAxiosRequestConfig) => {
    if (isPageClosed()) throw new RequestRefusedError('page closed')
    if (isDevMode) return requestConfig
    const current = registration
    if (!current) throw new RequestRefusedError('no token source registered')

    let token: string | null = null
    try {
      token = await current.getAccessToken()
    } catch (error) {
      console.error('[Auth] Initial token fetch failed:', {
        error: error instanceof Error ? error.message : String(error),
        errorName: error instanceof Error ? error.name : 'unknown',
        url: requestConfig.url,
        timestamp: new Date().toISOString(),
      })
    }
    // Checked after the fetch: the page can close, or AuthProvider unmount, while it is pending.
    if (registration !== current) throw new RequestRefusedError('token source changed')
    if (isPageClosed()) throw new RequestRefusedError('page closed')

    const cfg = requestConfig as InternalAxiosRequestConfig & { _senderUserId?: string | null }
    if (!token) {
      // A retry carries the earlier attempt's header; it must not leave unchecked.
      removeAuthorization(requestConfig.headers)
      cfg._senderUserId = null
      return requestConfig
    }
    // Three separate checks: a page with no owner and an unreadable subject are both null.
    const owner = getPageOwnerId()
    const subject = jwtSubject(token)
    if (owner === null || subject === null || subject !== owner) {
      throw new RequestRefusedError('token is not the page owner\'s')
    }
    requestConfig.headers.Authorization = `Bearer ${token}`
    // The terminal-401 guard compares the sender with the account active when the response arrives.
    cfg._senderUserId = subject
    return requestConfig
  },
  (error: AxiosError) => Promise.reject(error),
)

api.interceptors.response.use(
  (response) => {
    if (isPageClosed()) return Promise.reject(new RequestRefusedError('page closed'))
    return response
  },
  async (error: AxiosError) => {
    const deletedSender = error.response?.status === 401 && !isDevMode ? accountDeletedSender(error) : null
    // Before every other check, on a closed page and during the sender's own deletion too: the server's account_deleted
    // proves that deletion, and the removal touches only the sender's entries.
    if (deletedSender !== null) removeAccountEntries(deletedSender)
    if (isPageClosed()) return Promise.reject(error)
    if (error.response?.status === 401 && !isDevMode) {
      const current = registration
      if (!current) return Promise.reject(error)
      const sender = senderOf(error)
      const errorCode = errorCodeOf(error)
      if (sender !== null && sender === useSessionExpiryStore.getState().deletingUserId) {
        if (errorCode === 'account_deleted') accountDeletionEvidence.publish(sender)
        return Promise.reject(error)
      }
      if (errorCode === 'account_deleted') {
        // Cleanup clears shared browser data, so a stale response must not affect another signed-in account.
        const active = current.getActiveUserId()
        if (active !== null && sender !== active) {
          return Promise.reject(error)
        }
        if (!current.handledSubjects.has(sender)) {
          // Latch before invoking teardown so concurrent 401s cannot both start it.
          current.handledSubjects.add(sender)
          try {
            current.onAccountDeleted(sender)
          } catch (err) {
            current.handledSubjects.delete(sender)
            console.warn(
              '[account-deletion] terminal teardown failed',
              err instanceof Error ? err.name : String(err),
            )
          }
        }
        return Promise.reject(error)
      }

      const requestConfig = error.config as (InternalAxiosRequestConfig & { _retryAuth?: boolean }) | undefined

      if (requestConfig && !requestConfig._retryAuth) {
        requestConfig._retryAuth = true
        try {
          if (!current.refreshPromise) {
            const refresh: Promise<string | null> = current.getAccessToken({ skipCache: true }).finally(() => {
              if (current.refreshPromise === refresh) current.refreshPromise = null
            })
            current.refreshPromise = refresh
          }
          const token = await current.refreshPromise
          // The page can close, or AuthProvider unmount and mount again, during the refresh.
          if (isPageClosed() || registration !== current) return Promise.reject(error)
          // Deletion can start while the token refresh is in flight.
          if (sender !== null && sender === useSessionExpiryStore.getState().deletingUserId) {
            return Promise.reject(error)
          }
          // The request gate fetches the token again and sets the header, so the retry carries only a checked token.
          if (token) return api.request(requestConfig)
          // null token: no session to mint from - fall through to the expiry path
        } catch (error) {
          console.error('[Auth] Token refresh failed:', {
            error: error instanceof Error ? error.message : String(error),
            errorName: error instanceof Error ? error.name : 'unknown',
            url: requestConfig.url,
            timestamp: new Date().toISOString(),
          })
          // Fall through to the expiry path below
        }
      }

      // A closed page or a replaced registration holds nothing: no one would send it.
      if (isPageClosed() || registration !== current) return Promise.reject(error)

      // Session expired: park the request for automatic retry after in-place
      // re-auth without unmounting the editor.
      if (requestConfig) {
        return useSessionExpiryStore.getState().parkRequest(
          () => {
            // Re-auth minted a new session; clear the retry marker so the
            // replayed request gets one fresh 401-retry cycle of its own.
            requestConfig._retryAuth = false
            delete requestConfig.headers?.Authorization
            return api.request(requestConfig)
          },
          error,
          sender,
        )
      }
    }
    if (error.response?.status === 402) {
      // Quota exceeded - show resource-specific message with pricing link
      const data = error.response.data as { resource?: string; limit?: number; error_code?: string }
      if (data?.error_code === 'QUOTA_EXCEEDED') {
        const resource = data.resource ?? 'item'
        const limit = data.limit ?? 0
        toast.error(
          <span>
            You've reached the limit of {limit.toLocaleString()} {resource}s.{' '}
            <a href="/pricing" className="underline font-medium">Manage your plan</a>
          </span>,
          { id: 'quota-exceeded' }
        )
      }
    }
    if (error.response?.status === 429) {
      // Two distinct 429 flavors:
      //   (1) Tiddly rate limiter — tier-bucket exhausted, pricing upsell is relevant.
      //       Sets `Retry-After`; no `error_code`.
      //   (2) Upstream LLM provider rate limit — `error_code: llm_rate_limited`,
      //       no `Retry-After`. Pricing link would mislead (user's plan is fine;
      //       it's the provider that's busy), so show provider-busy copy instead.
      const data = error.response.data as { error_code?: string }
      if (data?.error_code === 'llm_rate_limited') {
        toast.error(
          'The AI provider is busy right now. Please try again in a moment.',
          { id: 'rate-limit' }
        )
      } else {
        const retryAfter = error.response.headers['retry-after']
        const waitText = retryAfter
          ? `Please wait ${retryAfter} seconds.`
          : 'Please try again later.'
        toast.error(
          <span>
            Too many requests. {waitText}{' '}
            <a href="/pricing" className="underline font-medium">Higher limits available</a>
          </span>,
          { id: 'rate-limit' }
        )
      }
    }
    return Promise.reject(error)
  },
)

/**
 * Registers how the request gate gets a token and handles a deleted account,
 * replacing any earlier registration. Called by AuthProvider while it is mounted.
 *
 * Retry an ordinary 401 once with a fresh token, sharing any refresh in flight.
 * If the session is expired, park the request for in-place sign-in so the editor
 * and its unsaved work stay mounted.
 *
 * Suppress the deleting sender's 401s even after confirmation: in-flight requests can
 * return after the deletion attempt ends or the tab signs in as someone else.
 *
 * Returns a cleanup that removes this registration if it is still the current
 * one. With no registration, production mode refuses every request.
 *
 * @param getAccessToken - Function to get the current session token (null = no session)
 * @param onAccountDeleted - Seam-provided terminal teardown for a deleted account
 * @param getActiveUserId - Returns the currently-active user id (null = signed out), for the cross-account guard
 */
export function setupAuthInterceptor(
  getAccessToken: GetAccessTokenFn,
  onAccountDeleted: (senderUserId: string | null) => void,
  getActiveUserId: () => string | null,
): () => void {
  const entry: AuthRegistration = {
    getAccessToken,
    onAccountDeleted,
    getActiveUserId,
    refreshPromise: null,
    handledSubjects: new Set(),
  }
  registration = entry
  return () => {
    if (registration === entry) registration = null
  }
}

/**
 * Get current policy versions (public endpoint, no auth required).
 * Used by public pages to display version dates.
 */
export async function getPolicyVersions(): Promise<PolicyVersions> {
  // Use axios directly instead of api instance to avoid auth interceptors
  const response = await axios.get<PolicyVersions>(`${config.apiUrl}/consent/versions`)
  return response.data
}
