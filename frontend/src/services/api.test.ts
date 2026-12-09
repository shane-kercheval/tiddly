import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { api, RequestRefusedError, setupAuthInterceptor } from './api'
import { config } from '../config'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { closePage, isPageClosed, setPageOwnerForTests } from '../utils/pageSession'
import { accountDeletionEvidence } from '../utils/accountDeletionSignals'
import toast from 'react-hot-toast'
import { isValidElement } from 'react'

let mockDevMode = false

vi.mock('../config', () => ({
  config: {
    apiUrl: 'http://localhost:8000',
  },
  get isDevMode() {
    return mockDevMode
  },
}))

// Mock react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: {
    error: vi.fn(),
  },
}))

// Type for accessing internal axios interceptor handlers
interface AxiosInterceptorHandler {
  fulfilled?: (value: unknown) => unknown
  rejected?: (error: unknown) => unknown
}

/** Get the last registered response error handler. */
function getErrorHandler(): ((error: unknown) => unknown) | undefined {
  const handlers = (api.interceptors.response as unknown as { handlers: AxiosInterceptorHandler[] }).handlers
  return handlers[handlers.length - 1]?.rejected
}

/** Get the last registered request fulfilled handler (stamps the sender identity). */
function getRequestHandler(): ((config: unknown) => unknown) | undefined {
  const handlers = (api.interceptors.request as unknown as { handlers: AxiosInterceptorHandler[] }).handlers
  return handlers[handlers.length - 1]?.fulfilled
}

/** Build an unsigned JWT carrying the given `sub` claim (for identity-stamp tests). */
function fakeJwt(sub: string): string {
  const seg = (obj: unknown): string =>
    btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${seg({ alg: 'none' })}.${seg({ sub })}.sig`
}

function interceptorCounts(): { request: number; response: number } {
  const count = (manager: unknown): number =>
    (manager as { handlers: (AxiosInterceptorHandler | null)[] }).handlers.filter(Boolean).length
  return { request: count(api.interceptors.request), response: count(api.interceptors.response) }
}

function respond(config: InternalAxiosRequestConfig, status = 200): AxiosResponse {
  return { data: {}, status, statusText: String(status), headers: {}, config }
}

function okAdapter(): ReturnType<typeof vi.fn<AxiosAdapter>> {
  return vi.fn<AxiosAdapter>(async (config) => respond(config))
}

/** Answers the first request with a 401 and every later one with a 200. */
function unauthorizedOnceAdapter(): ReturnType<typeof vi.fn<AxiosAdapter>> {
  let calls = 0
  return vi.fn<AxiosAdapter>(async (config) => {
    calls += 1
    if (calls === 1) {
      throw new AxiosError('Unauthorized', undefined, config, undefined, respond(config, 401))
    }
    return respond(config)
  })
}

function authorizationOf(adapter: ReturnType<typeof vi.fn<AxiosAdapter>>, call = 0): unknown {
  return adapter.mock.calls[call]?.[0].headers.get('Authorization')
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

/** Extract text content from a React element's props (shallow). */
function getToastText(): string {
  const call = vi.mocked(toast.error).mock.calls[0]
  if (!call) return ''
  const element = call[0]
  if (typeof element === 'string') return element
  // React element — extract children text recursively
  if (isValidElement(element) && element.props) {
    const children = (element.props as { children?: unknown }).children
    return Array.isArray(children)
      ? children.map((c: unknown) => {
          if (typeof c === 'string') return c
          if (isValidElement(c) && c.props) return (c.props as { children?: string }).children ?? ''
          return ''
        }).join('')
      : String(children ?? '')
  }
  return ''
}

/** Extract the href from the first anchor element in the toast JSX. */
function getToastLinkHref(): string | null {
  const call = vi.mocked(toast.error).mock.calls[0]
  if (!call) return null
  const element = call[0]
  if (!isValidElement(element) || !element.props) return null
  const children = (element.props as { children?: unknown }).children
  if (!Array.isArray(children)) return null
  for (const child of children) {
    if (isValidElement(child)) {
      const href = (child.props as { href?: string }).href
      if (href) return href
    }
  }
  return null
}

describe('api', () => {
  it('should have baseURL configured from config', () => {
    expect(api.defaults.baseURL).toBe(config.apiUrl)
  })

  it('should be an axios instance', () => {
    expect(api.get).toBeDefined()
    expect(api.post).toBeDefined()
    expect(api.put).toBeDefined()
    expect(api.delete).toBeDefined()
  })

  it('should have interceptors available', () => {
    expect(api.interceptors.request).toBeDefined()
    expect(api.interceptors.response).toBeDefined()
  })
})

describe('setupAuthInterceptor', () => {
  const mockOnAccountDeleted = vi.fn()
  const mockGetActiveUserId = vi.fn((): string | null => null)

  const mockParkRequest = vi.fn()
  const realParkRequest = useSessionExpiryStore.getState().parkRequest

  afterEach(() => {
    // The interceptors live for the whole file, so drop the registration a test
    // left: a new registration is the current one, and its cleanup removes it.
    setupAuthInterceptor(vi.fn(), vi.fn(), vi.fn())()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockDevMode = false
    mockParkRequest.mockReset()
    useSessionExpiryStore.setState({
      ...useSessionExpiryStore.getInitialState(),
      parkRequest: mockParkRequest,
    })
    // clearAllMocks doesn't reset mockReturnValue, so re-default the active user
    // to "signed out" each test (guard tests override it explicitly).
    mockGetActiveUserId.mockReturnValue(null)
  })

  describe('402 response handling', () => {
    it('shows quota exceeded toast with pricing link', async () => {
      const mockGetToken = vi.fn().mockResolvedValue('test-token')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const mock402Error = {
        response: {
          status: 402,
          data: { error_code: 'QUOTA_EXCEEDED', resource: 'bookmark', limit: 10, current: 10 },
        },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mock402Error)).rejects.toEqual(mock402Error)
      }

      expect(toast.error).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'quota-exceeded' }
      )
      const text = getToastText()
      expect(text).toContain('10')
      expect(text).toContain('bookmarks')
      expect(text).toContain('Manage your plan')
      expect(getToastLinkHref()).toBe('/pricing')
    })

    it('does not show toast for non-quota 402', async () => {
      const mockGetToken = vi.fn().mockResolvedValue('test-token')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const mock402Error = {
        response: {
          status: 402,
          data: { error_code: 'SOMETHING_ELSE' },
        },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mock402Error)).rejects.toEqual(mock402Error)
      }

      expect(toast.error).not.toHaveBeenCalled()
    })
  })

  describe('429 response handling', () => {
    it('shows toast with retry-after and pricing link when 429 with header', async () => {
      const mockGetToken = vi.fn().mockResolvedValue('test-token')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const mock429Error = {
        response: {
          status: 429,
          headers: { 'retry-after': '30' },
        },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mock429Error)).rejects.toEqual(mock429Error)
      }

      expect(toast.error).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'rate-limit' }
      )
      const text = getToastText()
      expect(text).toContain('30 seconds')
      expect(text).toContain('Higher limits available')
      expect(getToastLinkHref()).toBe('/pricing')
    })

    it('shows provider-busy toast without pricing link or retry-after on 429 with llm_rate_limited', async () => {
      const mockGetToken = vi.fn().mockResolvedValue('test-token')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      // Upstream LLM provider throttle — backend does not set Retry-After,
      // so the toast must not render a "wait N seconds" countdown.
      const mock429Error = {
        response: {
          status: 429,
          headers: {},
          data: { error_code: 'llm_rate_limited', detail: 'LLM provider rate limit exceeded.' },
        },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mock429Error)).rejects.toEqual(mock429Error)
      }

      expect(toast.error).toHaveBeenCalledWith(
        expect.any(String),
        { id: 'rate-limit' }
      )
      const text = getToastText()
      expect(text).toContain('provider is busy')
      expect(text).not.toContain('Higher limits available')
      expect(text).not.toMatch(/\d+\s*seconds/)
      expect(text).not.toContain('undefined')
      expect(getToastLinkHref()).toBeNull()
    })

    it('shows generic toast with pricing link when 429 without retry-after', async () => {
      const mockGetToken = vi.fn().mockResolvedValue('test-token')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const mock429Error = {
        response: {
          status: 429,
          headers: {},
        },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mock429Error)).rejects.toEqual(mock429Error)
      }

      expect(toast.error).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'rate-limit' }
      )
      const text = getToastText()
      expect(text).toContain('try again later')
      expect(text).toContain('Higher limits available')
      expect(getToastLinkHref()).toBe('/pricing')
    })

    it('does not show toast for non-429 errors', async () => {
      const mockGetToken = vi.fn().mockResolvedValue('test-token')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const mock500Error = {
        response: { status: 500, headers: {} },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mock500Error)).rejects.toEqual(mock500Error)
      }

      expect(toast.error).not.toHaveBeenCalled()
    })
  })

  describe('401 response handling (one retry, then the session-expiry path)', () => {
    it('retries once with a fresh-minted token and resolves', async () => {
      const mockGetToken = vi.fn().mockResolvedValue('fresh-token')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const requestSpy = vi.spyOn(api, 'request').mockResolvedValue({ data: 'ok' })
      const mock401Error = {
        response: { status: 401 },
        config: { headers: {} },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mock401Error)).resolves.toEqual({ data: 'ok' })
      }

      expect(requestSpy).toHaveBeenCalledTimes(1)
      expect(mockGetToken).toHaveBeenCalledWith({ skipCache: true })
      expect(mockParkRequest).not.toHaveBeenCalled()
      requestSpy.mockRestore()
    })

    it('parks the request for re-auth when the retry also 401s — never rejects to a logout', async () => {
      const mockGetToken = vi.fn().mockResolvedValue('fresh-token')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)
      mockParkRequest.mockResolvedValue({ data: 'after-reauth' })

      const errorHandler = getErrorHandler()
      // _retryAuth already set: this 401 is the retry's own failure.
      const mock401Error = {
        response: { status: 401 },
        config: { headers: {}, _retryAuth: true },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mock401Error)).resolves.toEqual({ data: 'after-reauth' })
      }

      expect(mockParkRequest).toHaveBeenCalledTimes(1)
      // The parked retry callback must clear the retry marker and replay via api.request
      const retryFn = mockParkRequest.mock.calls[0]?.[0] as () => Promise<unknown>
      const requestSpy = vi.spyOn(api, 'request').mockResolvedValue({ data: 'replayed' })
      await expect(retryFn()).resolves.toEqual({ data: 'replayed' })
      expect(requestSpy).toHaveBeenCalledTimes(1)
      requestSpy.mockRestore()
    })

    it('parks the request when no token can be minted at all (no session)', async () => {
      const mockGetToken = vi.fn().mockResolvedValue(null)
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)
      mockParkRequest.mockResolvedValue({ data: 'after-reauth' })

      const errorHandler = getErrorHandler()
      const mock401Error = {
        response: { status: 401 },
        config: { headers: {} },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mock401Error)).resolves.toEqual({ data: 'after-reauth' })
      }

      expect(mockGetToken).toHaveBeenCalledWith({ skipCache: true })
      expect(mockParkRequest).toHaveBeenCalledTimes(1)
    })
  })

  describe('401s during and after account deletion', () => {
    function install(getToken: () => Promise<string | null>): (error: unknown) => unknown {
      mockParkRequest.mockImplementation((...args: Parameters<typeof realParkRequest>) => {
        const parked = realParkRequest(...args)
        queueMicrotask(() => useSessionExpiryStore.getState().reset())
        return parked
      })
      setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      const handler = getErrorHandler()
      if (!handler) throw new Error('No response interceptor')
      return handler
    }

    function unauthorized(sender: string, errorCode?: string): unknown {
      return {
        response: { status: 401, data: { error_code: errorCode } },
        config: { headers: {}, _senderUserId: sender },
      }
    }

    it.each([
      { label: 'during the hold', pending: true, active: null },
      { label: 'after the confirmation page mounts', pending: false, active: null },
      { label: 'after B signs in', pending: false, active: 'userB' },
    ])("rejects A's generic 401 $label without raising expiry", async ({ pending, active }) => {
      useSessionExpiryStore.setState({ deletionPending: pending, deletingUserId: 'userA' })
      mockGetActiveUserId.mockReturnValue(active)
      const token = vi.fn().mockResolvedValue(null)
      const handle = install(token)
      const expired: boolean[] = []
      const unsubscribe = useSessionExpiryStore.subscribe((state) => expired.push(state.expired))
      try {
        const error = unauthorized('userA')
        await expect(handle(error)).rejects.toBe(error)
        expect(expired).not.toContain(true)
        expect(useSessionExpiryStore.getState().expired).toBe(false)
        expect(token).not.toHaveBeenCalled()
        expect(mockParkRequest).not.toHaveBeenCalled()
      } finally {
        unsubscribe()
      }
    })

    it("parks B's 401 and raises expiry while A's deletion is pending", async () => {
      useSessionExpiryStore.setState({ deletionPending: true, deletingUserId: 'userA' })
      mockGetActiveUserId.mockReturnValue('userB')
      const handle = install(vi.fn().mockResolvedValue(null))
      const expired: boolean[] = []
      const unsubscribe = useSessionExpiryStore.subscribe((state) => expired.push(state.expired))
      try {
        const error = unauthorized('userB')
        await expect(handle(error)).rejects.toBe(error)
        expect(expired).toContain(true)
        expect(mockParkRequest).toHaveBeenCalledTimes(1)
      } finally {
        unsubscribe()
      }
    })

    it("does not refresh or replay A's 401 with B's available token", async () => {
      useSessionExpiryStore.setState({ deletionPending: false, deletingUserId: 'userA' })
      mockGetActiveUserId.mockReturnValue('userB')
      const token = vi.fn().mockResolvedValue(fakeJwt('userB'))
      const handle = install(token)
      const replay = vi.spyOn(api, 'request').mockResolvedValue({ data: 'wrong account' })
      try {
        const error = unauthorized('userA')
        await expect(handle(error)).rejects.toBe(error)
        expect(token).not.toHaveBeenCalled()
        expect(replay).not.toHaveBeenCalled()
        expect(useSessionExpiryStore.getState().expired).toBe(false)
      } finally {
        replay.mockRestore()
      }
    })

    it('rejects a refresh already in flight when its sender begins deletion', async () => {
      let resolveRefresh!: (token: string | null) => void
      const refresh = new Promise<string | null>((resolve) => { resolveRefresh = resolve })
      const token = vi.fn(() => refresh)
      const handle = install(token)
      const replay = vi.spyOn(api, 'request').mockResolvedValue({ data: 'wrong account' })
      try {
        const error = unauthorized('userA')
        const outcome = expect(handle(error)).rejects.toBe(error)
        expect(token).toHaveBeenCalledWith({ skipCache: true })
        useSessionExpiryStore.setState({ deletionPending: true, deletingUserId: 'userA' })
        mockGetActiveUserId.mockReturnValue('userB')
        resolveRefresh(fakeJwt('userB'))

        await outcome
        expect(replay).not.toHaveBeenCalled()
        expect(useSessionExpiryStore.getState().expired).toBe(false)
      } finally {
        replay.mockRestore()
      }
    })

    it('does not raise expiry when an in-flight refresh rejects after its sender begins deletion', async () => {
      let rejectRefresh!: (error: Error) => void
      const refresh = new Promise<string | null>((_resolve, reject) => { rejectRefresh = reject })
      const handle = install(() => refresh)
      const expired: boolean[] = []
      const unsubscribe = useSessionExpiryStore.subscribe((state) => expired.push(state.expired))
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const error = unauthorized('userA')
        const outcome = expect(handle(error)).rejects.toBe(error)
        useSessionExpiryStore.setState({ deletionPending: true, deletingUserId: 'userA' })
        rejectRefresh(new Error('Refresh failed'))
        await outcome
        expect(expired).not.toContain(true)
        expect(useSessionExpiryStore.getState().pending).toHaveLength(0)
      } finally {
        unsubscribe()
        log.mockRestore()
      }
    })

    it('does not run terminal teardown twice for a page-initiated deletion', async () => {
      useSessionExpiryStore.setState({ deletionPending: true, deletingUserId: 'userA' })
      const handle = install(vi.fn())
      const error = unauthorized('userA', 'account_deleted')
      await expect(handle(error)).rejects.toBe(error)
      expect(mockOnAccountDeleted).not.toHaveBeenCalled()
    })
  })

  describe('account_deleted terminal 401', () => {
    it('hands off to onAccountDeleted and rejects — no refresh, no park', async () => {
      const mockGetToken = vi.fn().mockResolvedValue('fresh-token')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const mockError = {
        response: { status: 401, data: { error_code: 'account_deleted' } },
        config: { headers: {} },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mockError)).rejects.toBe(mockError)
      }

      expect(mockOnAccountDeleted).toHaveBeenCalledTimes(1)
      expect(mockGetToken).not.toHaveBeenCalled() // no token refresh
      expect(mockParkRequest).not.toHaveBeenCalled() // never enters the expiry path
    })

    it('fires onAccountDeleted once across concurrent account_deleted 401s', async () => {
      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const makeError = (): unknown => ({
        response: { status: 401, data: { error_code: 'account_deleted' } },
        config: { headers: {} },
        isAxiosError: true,
      })

      if (errorHandler) {
        await Promise.allSettled([
          errorHandler(makeError()),
          errorHandler(makeError()),
          errorHandler(makeError()),
        ])
      }

      expect(mockOnAccountDeleted).toHaveBeenCalledTimes(1)
    })

    it('leaves an ordinary 401 (unrelated error_code) on the session-expiry path', async () => {
      const mockGetToken = vi.fn().mockResolvedValue(null)
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)
      mockParkRequest.mockResolvedValue({ data: 'after-reauth' })

      const errorHandler = getErrorHandler()
      const mockError = {
        response: { status: 401, data: { error_code: 'something_else' } },
        config: { headers: {} },
        isAxiosError: true,
      }

      if (errorHandler) {
        await errorHandler(mockError)
      }

      expect(mockOnAccountDeleted).not.toHaveBeenCalled()
      expect(mockParkRequest).toHaveBeenCalledTimes(1)
    })

    it('does NOT tear down when a different account is now active (cross-account guard)', async () => {
      mockGetActiveUserId.mockReturnValue('userB')
      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const mockError = {
        response: { status: 401, data: { error_code: 'account_deleted' } },
        config: { headers: {}, _senderUserId: 'userA' },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mockError)).rejects.toBe(mockError)
      }

      expect(mockOnAccountDeleted).not.toHaveBeenCalled()
    })

    it('tears down when the response identity is still the active one', async () => {
      mockGetActiveUserId.mockReturnValue('userA')
      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const mockError = {
        response: { status: 401, data: { error_code: 'account_deleted' } },
        config: { headers: {}, _senderUserId: 'userA' },
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mockError)).rejects.toBe(mockError)
      }

      expect(mockOnAccountDeleted).toHaveBeenCalledExactlyOnceWith('userA')
    })

    it('does NOT tear down when the sender is unverifiable and a user is active (fail closed)', async () => {
      mockGetActiveUserId.mockReturnValue('userB')
      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)

      const errorHandler = getErrorHandler()
      const mockError = {
        response: { status: 401, data: { error_code: 'account_deleted' } },
        config: { headers: {} }, // no _senderUserId — sender can't be verified
        isAxiosError: true,
      }

      if (errorHandler) {
        await expect(errorHandler(mockError)).rejects.toBe(mockError)
      }

      expect(mockOnAccountDeleted).not.toHaveBeenCalled()
    })

    it('re-arms terminal handling for a later, different identity (latch is per-identity, not global)', async () => {
      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)
      const errorHandler = getErrorHandler()

      // A is deleted while A is active → teardown fires.
      mockGetActiveUserId.mockReturnValue('userA')
      const errorA = {
        response: { status: 401, data: { error_code: 'account_deleted' } },
        config: { headers: {}, _senderUserId: 'userA' },
        isAxiosError: true,
      }
      if (errorHandler) await expect(errorHandler(errorA)).rejects.toBe(errorA)

      // Later in the same SPA session, B is active and B is deleted → must fire
      // AGAIN (a global latch would silently no-op this).
      mockGetActiveUserId.mockReturnValue('userB')
      const errorB = {
        response: { status: 401, data: { error_code: 'account_deleted' } },
        config: { headers: {}, _senderUserId: 'userB' },
        isAxiosError: true,
      }
      if (errorHandler) await expect(errorHandler(errorB)).rejects.toBe(errorB)

      expect(mockOnAccountDeleted).toHaveBeenCalledTimes(2)
    })

    it('retries a later response for the same identity if the first teardown throws', async () => {
      mockGetActiveUserId.mockReturnValue('userA')
      // A teardown failure must leave later responses for this account eligible to retry it.
      mockOnAccountDeleted.mockImplementationOnce(() => {
        throw new Error('teardown failed')
      })
      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)
      const errorHandler = getErrorHandler()
      const make = (): unknown => ({
        response: { status: 401, data: { error_code: 'account_deleted' } },
        config: { headers: {}, _senderUserId: 'userA' },
        isAxiosError: true,
      })

      const e1 = make()
      const e2 = make()
      if (errorHandler) {
        await expect(errorHandler(e1)).rejects.toBe(e1)
        await expect(errorHandler(e2)).rejects.toBe(e2)
      }

      expect(mockOnAccountDeleted).toHaveBeenCalledTimes(2)
    })
  })

  describe('request identity stamp (cross-account guard input)', () => {
    it('stamps _senderUserId from the attached token sub, not the active user', async () => {
      // Token belongs to A, but the active user has since switched to B; the
      // stamp must reflect the TOKEN (A), so a stale A response never matches B.
      const mockGetToken = vi.fn().mockResolvedValue(fakeJwt('userA'))
      mockGetActiveUserId.mockReturnValue('userB')
      setPageOwnerForTests('userA')
      setupAuthInterceptor(mockGetToken, mockOnAccountDeleted, mockGetActiveUserId)

      const requestHandler = getRequestHandler()
      const config: { headers: Record<string, string>; _senderUserId?: string | null } = { headers: {} }
      if (requestHandler) {
        await requestHandler(config)
      }

      expect(config._senderUserId).toBe('userA')
    })
  })

  describe('request gate', () => {
    it("refuses another account's token without sending it", async () => {
      setPageOwnerForTests('userA')
      setupAuthInterceptor(async () => fakeJwt('userB'), mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = okAdapter()

      await expect(api.get('/notes/', { adapter })).rejects.toBeInstanceOf(RequestRefusedError)
      expect(adapter).not.toHaveBeenCalled()
    })

    it("sends the owner's token", async () => {
      setPageOwnerForTests('userA')
      setupAuthInterceptor(async () => fakeJwt('userA'), mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = okAdapter()

      await api.get('/notes/', { adapter })
      expect(authorizationOf(adapter)).toBe(`Bearer ${fakeJwt('userA')}`)
    })

    it.each([
      { label: 'a page with no owner', owner: null, token: fakeJwt('userA') },
      { label: 'a token with an unreadable subject', owner: 'userA', token: 'opaque-token' },
      { label: 'a page with no owner and a token with an unreadable subject', owner: null, token: 'opaque-token' },
    ])('refuses a token on $label', async ({ owner, token }) => {
      setPageOwnerForTests(owner)
      setupAuthInterceptor(async () => token, mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = okAdapter()

      await expect(api.get('/notes/', { adapter })).rejects.toBeInstanceOf(RequestRefusedError)
      expect(adapter).not.toHaveBeenCalled()
    })

    it("refuses the owner's token on a closed page", async () => {
      setPageOwnerForTests('userA')
      closePage('signed-out')
      const getToken = vi.fn(async () => fakeJwt('userA'))
      setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = okAdapter()

      await expect(api.get('/notes/', { adapter })).rejects.toBeInstanceOf(RequestRefusedError)
      expect(adapter).not.toHaveBeenCalled()
      expect(getToken).not.toHaveBeenCalled()
    })

    it('sends nothing when the page closes while the token fetch is pending', async () => {
      setPageOwnerForTests('userA')
      const token = deferred<string | null>()
      const getToken = vi.fn(() => token.promise)
      setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = okAdapter()

      const request = api.get('/notes/', { adapter })
      await vi.waitFor(() => expect(getToken).toHaveBeenCalledOnce())
      closePage('account-changed')
      token.resolve(fakeJwt('userA'))

      await expect(request).rejects.toBeInstanceOf(RequestRefusedError)
      expect(adapter).not.toHaveBeenCalled()
    })

    it.each(['removed', 'replaced'])(
      'refuses a request whose registration is %s while its token fetch is pending',
      async (change) => {
        setPageOwnerForTests('userA')
        const token = deferred<string | null>()
        const getToken = vi.fn(() => token.promise)
        const cleanup = setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
        const adapter = okAdapter()

        const request = api.get('/notes/', { adapter })
        await vi.waitFor(() => expect(getToken).toHaveBeenCalledOnce())
        cleanup()
        const newGetToken = vi.fn(async () => fakeJwt('userA'))
        if (change === 'replaced') setupAuthInterceptor(newGetToken, mockOnAccountDeleted, mockGetActiveUserId)
        token.resolve(fakeJwt('userA'))

        await expect(request).rejects.toBeInstanceOf(RequestRefusedError)
        expect(adapter).not.toHaveBeenCalled()
        expect(newGetToken).not.toHaveBeenCalled()
      },
    )

    it.each([
      { label: 'returns no token', getToken: async (): Promise<string | null> => null },
      { label: 'throws', getToken: async (): Promise<string | null> => { throw new Error('offline') } },
    ])('removes a stale Authorization header in any letter case when the token fetch $label', async ({ getToken }) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      setPageOwnerForTests('userA')
      setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = okAdapter()

      await api.get('/notes/', { adapter, headers: { authorization: `Bearer ${fakeJwt('userB')}` } })
      await api.get('/notes/', { adapter, headers: new AxiosHeaders({ Authorization: `Bearer ${fakeJwt('userB')}` }) })

      expect(adapter).toHaveBeenCalledTimes(2)
      expect(authorizationOf(adapter, 0)).toBeUndefined()
      expect(authorizationOf(adapter, 1)).toBeUndefined()
      vi.mocked(console.error).mockRestore()
    })

    it.each(['Authorization', 'authorization'])(
      'removes a stale %s header from a plain headers object when there is no token',
      async (name) => {
        setPageOwnerForTests('userA')
        setupAuthInterceptor(async () => null, mockOnAccountDeleted, mockGetActiveUserId)
        const requestConfig = { headers: { [name]: `Bearer ${fakeJwt('userB')}`, Accept: 'application/json' } }

        await getRequestHandler()?.(requestConfig)

        expect(requestConfig.headers).toEqual({ Accept: 'application/json' })
      },
    )

    it('refuses a first request made after another account became active on the page', async () => {
      // Stands for a paused mutation or the sidebar's delayed save, which start
      // with no earlier request to compare against.
      setPageOwnerForTests('userA')
      let active = 'userA'
      setupAuthInterceptor(async () => fakeJwt(active), mockOnAccountDeleted, mockGetActiveUserId)
      active = 'userB'
      const adapter = okAdapter()

      await expect(api.put('/settings/sidebar', { items: [] }, { adapter })).rejects.toBeInstanceOf(RequestRefusedError)
      expect(adapter).not.toHaveBeenCalled()
    })

    it('rejects a success that arrives after the page closed', async () => {
      setPageOwnerForTests('userA')
      setupAuthInterceptor(async () => fakeJwt('userA'), mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = vi.fn<AxiosAdapter>(async (config) => {
        closePage('account-changed')
        return respond(config)
      })

      await expect(api.get('/notes/', { adapter })).rejects.toBeInstanceOf(RequestRefusedError)
    })

    it.each([undefined, 'account_deleted'])(
      'rejects a 401 (error code %s) on a closed page without a refresh, parking, or a teardown',
      async (errorCode) => {
        setPageOwnerForTests('userA')
        const getToken = vi.fn(async () => fakeJwt('userA'))
        mockGetActiveUserId.mockReturnValue('userA')
        setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
        closePage('account-changed')
        const error = {
          response: { status: 401, data: { error_code: errorCode } },
          config: { headers: {}, _senderUserId: 'userA' },
        }

        await expect(getErrorHandler()?.(error)).rejects.toBe(error)
        expect(getToken).not.toHaveBeenCalled()
        expect(mockParkRequest).not.toHaveBeenCalled()
        expect(mockOnAccountDeleted).not.toHaveBeenCalled()
      },
    )

    it('sends nothing and parks nothing when the page closes during the 401 refresh', async () => {
      setPageOwnerForTests('userA')
      const refresh = deferred<string | null>()
      const getToken = vi.fn((options?: { skipCache?: boolean }) =>
        options?.skipCache ? refresh.promise : Promise.resolve(fakeJwt('userA')))
      setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = unauthorizedOnceAdapter()

      const request = api.post('/notes/', { title: 'Note from A' }, { adapter })
      await vi.waitFor(() => expect(getToken).toHaveBeenCalledWith({ skipCache: true }))
      closePage('account-changed')
      refresh.resolve(fakeJwt('userA'))

      await expect(request).rejects.toMatchObject({ response: { status: 401 } })
      expect(adapter).toHaveBeenCalledOnce()
      expect(mockParkRequest).not.toHaveBeenCalled()
    })

    it("sends the 401 retry with the owner's token that the request gate fetches for it", async () => {
      setPageOwnerForTests('userA')
      // Three tokens of A's, one per fetch: the first send, the refresh, and the gate's check of the retry.
      const tokens = ['first', 'refresh', 'retry'].map((label) => fakeJwt('userA').replace(/sig$/, label))
      const getToken = vi.fn(async (): Promise<string | null> => tokens[getToken.mock.calls.length - 1] ?? null)
      setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = unauthorizedOnceAdapter()

      await expect(api.post('/notes/', { title: 'Note from A' }, { adapter })).resolves.toMatchObject({ status: 200 })

      expect(getToken.mock.calls).toEqual([[], [{ skipCache: true }], []])
      expect(adapter).toHaveBeenCalledTimes(2)
      expect(authorizationOf(adapter, 1)).toBe(`Bearer ${tokens[2]}`)
    })

    it("refuses the 401 retry when the refresh returns another account's token on the owner's open page", async () => {
      setPageOwnerForTests('userA')
      let active = 'userA'
      const getToken = vi.fn((options?: { skipCache?: boolean }) => {
        if (options?.skipCache) active = 'userB'
        return Promise.resolve(fakeJwt(active))
      })
      setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = unauthorizedOnceAdapter()

      await expect(api.post('/notes/', { title: 'Note from A' }, { adapter })).rejects.toBeInstanceOf(RequestRefusedError)

      expect(isPageClosed()).toBe(false)
      expect(getToken).toHaveBeenCalledWith({ skipCache: true })
      expect(adapter).toHaveBeenCalledOnce()
      expect(authorizationOf(adapter)).toBe(`Bearer ${fakeJwt('userA')}`)
      expect(mockParkRequest).not.toHaveBeenCalled()
    })

    it.each([
      { deleting: null, label: 'no deletion in progress' },
      { deleting: 'userA', label: "the sender's deletion in progress" },
    ])("refuses requests when nothing is registered, and answers a 401 only by removing the sender's entries when it says account_deleted ($label)", async ({ deleting }) => {
      setPageOwnerForTests('userA')
      useSessionExpiryStore.setState({ deletingUserId: deleting })
      localStorage.setItem('tiddly:u:userA:draft:note:new', 'draft of userA')
      localStorage.setItem('tiddly:u:userB:draft:note:new', 'draft of userB')
      const evidence: string[] = []
      const stopEvidence = accountDeletionEvidence.subscribe((userId) => { evidence.push(userId) })
      const adapter = okAdapter()

      try {
        await expect(api.get('/notes/', { adapter })).rejects.toBeInstanceOf(RequestRefusedError)
        expect(adapter).not.toHaveBeenCalled()

        for (const errorCode of [undefined, 'account_deleted']) {
          const error = {
            response: { status: 401, data: { error_code: errorCode } },
            config: { headers: {}, _senderUserId: 'userA' },
          }
          await expect(getErrorHandler()?.(error)).rejects.toBe(error)
          expect(localStorage.getItem('tiddly:u:userA:draft:note:new')).toBe(errorCode === 'account_deleted' ? null : 'draft of userA')
        }
        expect(localStorage.getItem('tiddly:u:userB:draft:note:new')).toBe('draft of userB')
      } finally {
        stopEvidence()
        localStorage.clear()
      }
      expect(mockParkRequest).not.toHaveBeenCalled()
      expect(mockOnAccountDeleted).not.toHaveBeenCalled()
      expect(evidence).toEqual([])
    })

    it('keeps a later registration when an earlier cleanup runs', async () => {
      setPageOwnerForTests('userA')
      const first = setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)
      const getToken = vi.fn(async () => fakeJwt('userA'))
      setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      first()
      const adapter = okAdapter()

      await api.get('/notes/', { adapter })
      expect(interceptorCounts()).toEqual({ request: 1, response: 1 })
      expect(authorizationOf(adapter)).toBe(`Bearer ${fakeJwt('userA')}`)
    })

    it('sends nothing when the registration is removed while the 401 refresh is pending', async () => {
      setPageOwnerForTests('userA')
      const refresh = deferred<string | null>()
      const getToken = vi.fn((options?: { skipCache?: boolean }) =>
        options?.skipCache ? refresh.promise : Promise.resolve(fakeJwt('userA')))
      const cleanup = setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      const adapter = unauthorizedOnceAdapter()

      const request = api.post('/notes/', { title: 'Note from A' }, { adapter })
      await vi.waitFor(() => expect(getToken).toHaveBeenCalledWith({ skipCache: true }))
      cleanup()
      refresh.resolve(fakeJwt('userA'))

      await expect(request).rejects.toMatchObject({ response: { status: 401 } })
      expect(adapter).toHaveBeenCalledOnce()
      expect(mockParkRequest).not.toHaveBeenCalled()
    })

    it.each([
      { refreshed: 'userA', current: 'userA' },
      { refreshed: 'userA', current: 'userB' },
      { refreshed: 'userB', current: 'userA' },
      { refreshed: 'userB', current: 'userB' },
    ])(
      'rejects a 401 whose refresh ($refreshed) returns after a new registration ($current) replaced its own',
      async ({ refreshed, current }) => {
        setPageOwnerForTests('userA')
        const refresh = deferred<string | null>()
        const getToken = vi.fn((options?: { skipCache?: boolean }) =>
          options?.skipCache ? refresh.promise : Promise.resolve(fakeJwt('userA')))
        const cleanup = setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
        const adapter = unauthorizedOnceAdapter()

        const request = api.post('/notes/', { title: 'Note from A' }, { adapter })
        await vi.waitFor(() => expect(getToken).toHaveBeenCalledWith({ skipCache: true }))
        cleanup()
        setupAuthInterceptor(async () => fakeJwt(current), mockOnAccountDeleted, mockGetActiveUserId)
        refresh.resolve(fakeJwt(refreshed))

        await expect(request).rejects.toMatchObject({ response: { status: 401 } })
        expect(adapter).toHaveBeenCalledOnce()
        expect(mockParkRequest).not.toHaveBeenCalled()
      },
    )

    it.each(['returns no token', 'throws'])(
      'parks nothing when an old refresh %s after a new registration exists',
      async (outcome) => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        setPageOwnerForTests('userA')
        const refresh = deferred<string | null>()
        const getToken = vi.fn((options?: { skipCache?: boolean }) =>
          options?.skipCache ? refresh.promise : Promise.resolve(fakeJwt('userA')))
        const cleanup = setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
        const adapter = unauthorizedOnceAdapter()

        const request = api.post('/notes/', { title: 'Note from A' }, { adapter })
        await vi.waitFor(() => expect(getToken).toHaveBeenCalledWith({ skipCache: true }))
        cleanup()
        setupAuthInterceptor(async () => null, mockOnAccountDeleted, mockGetActiveUserId)
        if (outcome === 'throws') refresh.reject(new Error('offline'))
        else refresh.resolve(null)

        await expect(request).rejects.toMatchObject({ response: { status: 401 } })
        expect(adapter).toHaveBeenCalledOnce()
        expect(mockParkRequest).not.toHaveBeenCalled()
        vi.mocked(console.error).mockRestore()
      },
    )

    it("does not clear a new registration's pending refresh when an old refresh settles", async () => {
      setPageOwnerForTests('userA')
      const oldRefresh = deferred<string | null>()
      const cleanup = setupAuthInterceptor(() => oldRefresh.promise, mockOnAccountDeleted, mockGetActiveUserId)
      const unauthorized = (): unknown => ({ response: { status: 401 }, config: { headers: {} } })
      const oldHandler = getErrorHandler()
      const oldOutcome = oldHandler?.(unauthorized())
      cleanup()
      const newRefresh = deferred<string | null>()
      const newGetToken = vi.fn(() => newRefresh.promise)
      setupAuthInterceptor(newGetToken, mockOnAccountDeleted, mockGetActiveUserId)
      const first = getErrorHandler()?.(unauthorized())
      expect(newGetToken).toHaveBeenCalledOnce()

      oldRefresh.resolve(null)
      await expect(oldOutcome).rejects.toBeDefined()
      const second = getErrorHandler()?.(unauthorized())

      expect(newGetToken).toHaveBeenCalledOnce()
      newRefresh.resolve(null)
      mockParkRequest.mockRejectedValue(new Error('parked'))
      await Promise.allSettled([first, second])
    })

    it('passes requests and responses through on an open page in dev mode', async () => {
      mockDevMode = true
      const adapter = okAdapter()

      await expect(api.get('/notes/', { adapter })).resolves.toMatchObject({ status: 200 })
      expect(authorizationOf(adapter)).toBeUndefined()
    })

    it('refuses requests and rejects responses on a closed page in dev mode', async () => {
      mockDevMode = true
      setPageOwnerForTests('dev-user')
      const closingAdapter = vi.fn<AxiosAdapter>(async (config) => {
        closePage('set-aside')
        return respond(config)
      })
      await expect(api.get('/notes/', { adapter: closingAdapter })).rejects.toBeInstanceOf(RequestRefusedError)

      const adapter = okAdapter()
      await expect(api.get('/notes/', { adapter })).rejects.toBeInstanceOf(RequestRefusedError)
      expect(adapter).not.toHaveBeenCalled()
    })
  })

  describe("removing a deleted account's stored entries", () => {
    const A_DRAFT = 'tiddly:u:userA:draft:note:new'
    const A_AI = 'tiddly:u:userA:ai-config'
    const B_DRAFT = 'tiddly:u:userB:draft:note:new'
    const B_AI = 'tiddly:u:userB:ai-config'

    beforeEach(() => {
      localStorage.clear()
      for (const key of [A_DRAFT, A_AI, B_DRAFT, B_AI]) localStorage.setItem(key, `value of ${key}`)
      setPageOwnerForTests('userA')
    })

    function deletedResponse(sender: string | undefined, errorCode: string | undefined = 'account_deleted'): unknown {
      return {
        response: { status: 401, data: { error_code: errorCode } },
        config: { headers: {}, ...(sender === undefined ? {} : { _senderUserId: sender }) },
      }
    }

    function expectAEntriesRemovedAndBKept(): void {
      expect(localStorage.getItem(A_DRAFT)).toBeNull()
      expect(localStorage.getItem(A_AI)).toBeNull()
      expect(localStorage.getItem(B_DRAFT)).toBe(`value of ${B_DRAFT}`)
      expect(localStorage.getItem(B_AI)).toBe(`value of ${B_AI}`)
    }

    it("removes the sender's entries on an open page where the sender is active, and tears down", async () => {
      mockGetActiveUserId.mockReturnValue('userA')
      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)
      const error = deletedResponse('userA')

      await expect(getErrorHandler()?.(error)).rejects.toBe(error)

      expectAEntriesRemovedAndBKept()
      expect(mockOnAccountDeleted).toHaveBeenCalledExactlyOnceWith('userA')
    })

    it("removes the sender's entries when another account is active, and does not tear down", async () => {
      mockGetActiveUserId.mockReturnValue('userB')
      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)
      const error = deletedResponse('userA')

      await expect(getErrorHandler()?.(error)).rejects.toBe(error)

      expectAEntriesRemovedAndBKept()
      expect(mockOnAccountDeleted).not.toHaveBeenCalled()
    })

    it("removes the sender's entries on a closed page, leaves it closed, and does nothing else", async () => {
      const getToken = vi.fn(async () => fakeJwt('userA'))
      mockGetActiveUserId.mockReturnValue('userA')
      setupAuthInterceptor(getToken, mockOnAccountDeleted, mockGetActiveUserId)
      closePage('account-changed')
      const error = deletedResponse('userA')

      await expect(getErrorHandler()?.(error)).rejects.toBe(error)

      expectAEntriesRemovedAndBKept()
      expect(isPageClosed()).toBe(true)
      expect(getToken).not.toHaveBeenCalled()
      expect(mockOnAccountDeleted).not.toHaveBeenCalled()
      expect(mockParkRequest).not.toHaveBeenCalled()
    })

    it("removes the sender's entries on a page with no registration, and does nothing else", async () => {
      const evidence: string[] = []
      const stopEvidence = accountDeletionEvidence.subscribe((userId) => { evidence.push(userId) })
      const error = deletedResponse('userA')

      try {
        await expect(getErrorHandler()?.(error)).rejects.toBe(error)
      } finally {
        stopEvidence()
      }

      expectAEntriesRemovedAndBKept()
      expect(mockOnAccountDeleted).not.toHaveBeenCalled()
      expect(mockParkRequest).not.toHaveBeenCalled()
      expect(evidence).toEqual([])
    })

    it("removes the sender's entries when the sender's deletion is in progress", async () => {
      useSessionExpiryStore.setState({ deletingUserId: 'userA' })
      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)
      const error = deletedResponse('userA')

      await expect(getErrorHandler()?.(error)).rejects.toBe(error)

      expectAEntriesRemovedAndBKept()
    })

    it.each([
      { label: 'an account_deleted 401 with no known sender', error: deletedResponse(undefined) },
      { label: 'a 401 with another error code', error: deletedResponse('userA', 'token_expired') },
    ])("removes no account's entries for $label", async ({ error }) => {
      setupAuthInterceptor(vi.fn(async () => null), mockOnAccountDeleted, mockGetActiveUserId)
      mockParkRequest.mockRejectedValue(new Error('parked'))

      await expect(getErrorHandler()?.(error)).rejects.toBeDefined()

      for (const key of [A_DRAFT, A_AI, B_DRAFT, B_AI]) expect(localStorage.getItem(key)).toBe(`value of ${key}`)
    })

    it('removes no entries in dev mode', async () => {
      mockDevMode = true
      const error = deletedResponse('userA')

      await expect(getErrorHandler()?.(error)).rejects.toBe(error)

      for (const key of [A_DRAFT, A_AI, B_DRAFT, B_AI]) expect(localStorage.getItem(key)).toBe(`value of ${key}`)
    })
  })

  describe('interceptor lifecycle', () => {
    it('keeps one interceptor of each kind across setups, and its cleanup leaves them refusing requests', async () => {
      const cleanup = setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)
      cleanup()
      expect(interceptorCounts()).toEqual({ request: 1, response: 1 })
      const adapter = okAdapter()
      await expect(api.get('/notes/', { adapter })).rejects.toBeInstanceOf(RequestRefusedError)
      expect(adapter).not.toHaveBeenCalled()

      setupAuthInterceptor(vi.fn(), mockOnAccountDeleted, mockGetActiveUserId)
      expect(interceptorCounts()).toEqual({ request: 1, response: 1 })
    })
  })
})
