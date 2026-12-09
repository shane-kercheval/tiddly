import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import { AuthProvider } from './AuthProvider'
import { setupAuthInterceptor } from '../services/api'
import { useAuth, useClerk, useUser } from '@clerk/clerk-react'
import { useAuthStatus } from '../hooks/useAuthStatus'
import { useAuthActions } from '../hooks/useAuthActions'
import { queryClient } from '../queryClient'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { observeDeletionPage, runDeletionAttempt, useDeletionAttemptStore } from '../utils/accountDeletionAttempt'
import { getPageSnapshot } from '../utils/pageSession'
import { readReadingMode, writeReadingMode } from '../utils/readingModeCache'
import { aiConfigRows, storedAIConfig } from '../test/aiConfigStorage'
import { ClerkAPIResponseError } from '@clerk/shared/error'

// The global setup (test/setup.ts) mocks the seam hooks module-wide; these
// tests exist to verify the REAL seam bridge (seam call -> SDK call), so the
// real modules must be used — otherwise the probe below would silently read
// the global stub and pass regardless of the bridge's wiring. The assertion
// values are chosen to be impossible under the stub (its login is a no-op and
// its userId is 'test-user-id'), so a regression of this unmock fails loudly.
vi.unmock('../hooks/useAuthStatus')
vi.unmock('../hooks/useAuthActions')

const mockGetToken = vi.fn().mockResolvedValue('token')
const mockSignOut = vi.fn()
const mockOpenSignIn = vi.fn()
const mockOpenSignUp = vi.fn()

let mockIsDevMode = false

vi.mock('../config', () => ({
  config: {
    clerk: {
      publishableKey: 'pk_test_abc',
    },
  },
  get isDevMode() {
    return mockIsDevMode
  },
}))

vi.mock('../services/api', () => ({
  setupAuthInterceptor: vi.fn(),
}))

vi.mock('../queryClient', () => ({
  queryClient: { clear: vi.fn() },
}))

const clerkProviderProps = vi.fn()
vi.mock('@clerk/clerk-react', () => ({
  ClerkProvider: (props: { children: ReactNode }) => {
    clerkProviderProps(props)
    return <>{props.children}</>
  },
  useAuth: vi.fn(),
  useClerk: vi.fn(),
  useUser: vi.fn(),
}))

const mockReplaceLocation = vi.fn()
vi.mock('../utils/replaceLocation', () => ({
  replaceLocation: (path: string) => mockReplaceLocation(path),
}))

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => mockNavigate,
}))

// Renders what the real seam delivers to a consuming component: status as
// text, actions as buttons — so tests exercise the seam the way call sites do.
function SeamProbe(): ReactNode {
  const status = useAuthStatus()
  const { login, logout } = useAuthActions()
  return (
    <div>
      <span data-testid="user-id">{String(status.userId)}</span>
      <span data-testid="user-email">{String(status.userEmail)}</span>
      <span data-testid="is-authenticated">{String(status.isAuthenticated)}</span>
      <span data-testid="is-loading">{String(status.isLoading)}</span>
      <span data-testid="error">{status.error ? status.error.message : 'null'}</span>
      <button onClick={() => login({ mode: 'signup', returnTo: '/app/save-shared/notes/tok' })}>
        signup-with-return
      </button>
      <button onClick={() => login({ mode: 'login', returnTo: '/app/settings/tokens?x=1#y' })}>
        login-with-return
      </button>
      <button onClick={() => login({ mode: 'login', returnTo: 'https://evil.example.com' })}>
        login-with-unsafe-return
      </button>
      <button onClick={() => login()}>default-login</button>
      <button onClick={() => logout()}>seam-logout</button>
    </div>
  )
}

function probeTree(): ReactNode {
  return (
    <MemoryRouter>
      <AuthProvider>
        <SeamProbe />
      </AuthProvider>
    </MemoryRouter>
  )
}

function renderWithProbe(): ReturnType<typeof render> {
  return render(probeTree())
}

describe('AuthProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockReplaceLocation.mockReset()
    mockSignOut.mockReset().mockResolvedValue(undefined)
    mockNavigate.mockReset()
    mockIsDevMode = false
    vi.mocked(useAuth).mockReturnValue({
      isLoaded: true,
      isSignedIn: true,
      userId: 'user_clerk123',
      getToken: mockGetToken,
    } as unknown as ReturnType<typeof useAuth>)
    vi.mocked(useUser).mockReturnValue({
      user: { primaryEmailAddress: { emailAddress: 'real@example.com' } },
    } as unknown as ReturnType<typeof useUser>)
    vi.mocked(useClerk).mockReturnValue({
      openSignIn: mockOpenSignIn,
      openSignUp: mockOpenSignUp,
      signOut: mockSignOut,
      addListener: vi.fn(() => () => {}),
      status: 'ready',
    } as unknown as ReturnType<typeof useClerk>)
  })

  it('wires the interceptor to getToken, passing skipCache through on retry', async () => {
    render(
      <MemoryRouter>
        <AuthProvider>
          <div>child</div>
        </AuthProvider>
      </MemoryRouter>
    )

    await waitFor(() => expect(setupAuthInterceptor).toHaveBeenCalledTimes(1))
    const getAccessToken = vi.mocked(setupAuthInterceptor).mock.calls[0]?.[0]

    await getAccessToken?.({ skipCache: true })

    expect(mockGetToken).toHaveBeenCalledWith({ skipCache: true })
  })

  describe('deletion feedback at the auth boundary', () => {
    const account = { id: 'user_clerk123' }
    const outcomes = [
      { kind: 'failed', message: "You're offline." },
      { kind: 'failed', message: 'Account deletion is disabled.' },
      { kind: 'unconfirmed' },
    ] as const

    function setSession(sessionId: string | null): void {
      vi.mocked(useAuth).mockReturnValue({
        ...vi.mocked(useAuth)(), isSignedIn: sessionId !== null, sessionId, userId: sessionId ? account.id : null,
      } as ReturnType<typeof useAuth>)
    }

    beforeEach(() => setSession('original-session'))

    afterEach(() => {
      useDeletionAttemptStore.setState(useDeletionAttemptStore.getInitialState(), true)
      useSessionExpiryStore.setState(useSessionExpiryStore.getInitialState(), true)
    })

    it.each(outcomes)('clears a settled outcome on app logout (%o)', async (status) => {
      useDeletionAttemptStore.setState({ current: { owner: Symbol(), userId: account.id, status } })
      renderWithProbe()

      await userEvent.click(screen.getByRole('button', { name: 'seam-logout' }))

      expect(useDeletionAttemptStore.getState().current).toBeNull()
    })

    it.each(outcomes)('clears a settled outcome on fresh sign-in with the deletion page unmounted (%o)', (status) => {
      useDeletionAttemptStore.setState({ current: { owner: Symbol(), userId: account.id, status } })
      const { rerender } = renderWithProbe()
      setSession(null)
      rerender(probeTree())
      setSession('fresh-session')
      rerender(probeTree())

      expect(useDeletionAttemptStore.getState().current).toBeNull()
    })

    it.each(['app logout and sign-in', 'in-place sign-in'])(
      'keeps a sent request in flight across %s but drops its late refusal',
      async (boundary) => {
        const clerk = { user: account, addListener: () => () => {} }
        let refuse!: (error: Error) => void
        const deleteAccount = vi.fn(() => new Promise<void>((_resolve, reject) => { refuse = reject }))
        const { rerender } = renderWithProbe()
        const attempt = runDeletionAttempt({
          target: { ...account, delete: deleteAccount },
          clerk,
          verify: (send) => send(),
          pageLifetime: new AbortController().signal,
        })
        try {
          if (boundary === 'app logout and sign-in') {
            await userEvent.click(screen.getByRole('button', { name: 'seam-logout' }))
            expect(useDeletionAttemptStore.getState().current?.status.kind).toBe('pending')
          }
          setSession(null)
          rerender(probeTree())
          setSession('fresh-session')
          rerender(probeTree())
          expect(useDeletionAttemptStore.getState().current?.status.kind).toBe('pending')
          expect(useSessionExpiryStore.getState().deletionPending).toBe(true)
        } finally {
          refuse(new ClerkAPIResponseError('Account deletion is disabled.', { status: 403, data: [] }))
          await attempt
        }

        expect(deleteAccount).toHaveBeenCalledOnce()
        expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
        expect(useDeletionAttemptStore.getState().current).toBeNull()
      },
    )

    it('does not publish a refusal after Clerk has replaced the session, even before React renders it', async () => {
      const clerk = { user: account, session: { id: 'original-session' }, addListener: () => () => {} }
      let refuse!: (error: Error) => void
      const attempt = runDeletionAttempt({
        target: { ...account, delete: () => new Promise<void>((_resolve, reject) => { refuse = reject }) },
        clerk,
        verify: (send) => send(),
        pageLifetime: new AbortController().signal,
      })

      clerk.session = { id: 'fresh-session' }
      refuse(new ClerkAPIResponseError('Account deletion is disabled.', { status: 403, data: [] }))
      await attempt

      expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
      expect(useDeletionAttemptStore.getState().current).toBeNull()
    })

    it('does not keep an old recovery screen when the user signs in again on the deletion page', async () => {
      vi.useFakeTimers()
      const page = new AbortController()
      observeDeletionPage(page.signal)
      const { rerender } = renderWithProbe()
      const attempt = runDeletionAttempt({
        target: { ...account, delete: vi.fn().mockRejectedValue(new Error('Response lost')) },
        clerk: { user: account, addListener: () => () => {} },
        verify: (send) => send(),
        pageLifetime: page.signal,
      })
      try {
        await vi.advanceTimersByTimeAsync(2000)
        expect(useDeletionAttemptStore.getState().current?.status.kind).toBe('unconfirmed')
        expect(useSessionExpiryStore.getState().deletionPending).toBe(true)
        setSession(null)
        rerender(probeTree())
        setSession('fresh-session')
        rerender(probeTree())
        await vi.advanceTimersByTimeAsync(0)

        expect(useDeletionAttemptStore.getState().current).toBeNull()
        expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
        expect(mockReplaceLocation).not.toHaveBeenCalled()
      } finally {
        page.abort()
        await attempt
        vi.useRealTimers()
      }
    })
  })

  describe('account-deletion terminal teardown', () => {
    afterEach(() => {
      window.dispatchEvent(new Event('pagehide'))
      // Reset the real stores/localStorage this teardown mutates so it can't leak.
      useAIStore.getState().clearAllKeys()
      useSessionExpiryStore.getState().reset()
      useSessionExpiryStore.setState(useSessionExpiryStore.getInitialState(), true)
      localStorage.clear()
    })

    /** Render and return the onAccountDeleted callback the interceptor was wired with. */
    async function getOnAccountDeleted(): Promise<(sender: string | null) => void> {
      render(
        <MemoryRouter>
          <AuthProvider><div /></AuthProvider>
        </MemoryRouter>
      )
      await waitFor(() => expect(setupAuthInterceptor).toHaveBeenCalled())
      const fn = vi.mocked(setupAuthInterceptor).mock.calls[0]?.[1]
      expect(fn).toBeTypeOf('function')
      if (!fn) throw new Error('Interceptor was not installed')
      return fn
    }

    it('protects a different active identity and tears down for the matching sender', async () => {
      vi.mocked(useClerk).mockReturnValue({
        ...vi.mocked(useClerk)(),
        user: { id: 'userB' },
      } as ReturnType<typeof useClerk>)

      const onAccountDeleted = await getOnAccountDeleted()
      onAccountDeleted('userA')
      expect(useSessionExpiryStore.getState().deletionConfirmation).toBeNull()
      expect(useSessionExpiryStore.getState().deliberateLogout).toBe(false)
      expect(queryClient.clear).not.toHaveBeenCalled()
      expect(mockReplaceLocation).not.toHaveBeenCalled()
      expect(mockNavigate).not.toHaveBeenCalled()
      expect(mockSignOut).not.toHaveBeenCalled()

      onAccountDeleted('userB')
      expect(queryClient.clear).toHaveBeenCalledTimes(1)
      expect(mockReplaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(mockNavigate).not.toHaveBeenCalled()
      expect(mockSignOut).not.toHaveBeenCalled()
    })

    it("clears the deleted user's BYOK keys + drafts + reading-mode cache and navigates to the terminal page", async () => {
      const otherAccountAI = storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'sk-of-userB', model: null } }))
      useAIStore.getState().setApiKey('suggestions', 'sk-secret')
      localStorage.setItem('tiddly:u:user_clerk123:draft:note:x', 'draft')
      localStorage.setItem('tiddly:u:user_clerk123:ai-config', storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'sk-secret', model: null } })))
      localStorage.setItem('tiddly:u:userB:draft:note:x', 'draft of userB')
      localStorage.setItem('tiddly:u:userB:ai-config', otherAccountAI)
      writeReadingMode('note-x', true)

      const onAccountDeleted = await getOnAccountDeleted()
      onAccountDeleted('user_clerk123')

      expect(mockReplaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(mockNavigate).not.toHaveBeenCalled()
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
      expect(localStorage.getItem('tiddly:u:user_clerk123:draft:note:x')).toBeNull()
      expect(localStorage.getItem('tiddly:u:user_clerk123:ai-config')).toBeNull()
      expect(localStorage.getItem('tiddly:u:userB:draft:note:x')).toBe('draft of userB')
      expect(localStorage.getItem('tiddly:u:userB:ai-config')).toBe(otherAccountAI)
      expect(readReadingMode('note-x')).toBe(false)
      expect(queryClient.clear).toHaveBeenCalled()
      expect(mockSignOut).not.toHaveBeenCalled()
    })

    it('still navigates when a cleanup step throws (best-effort teardown)', async () => {
      vi.mocked(queryClient.clear).mockImplementationOnce(() => {
        throw new Error('storage unavailable')
      })

      const onAccountDeleted = await getOnAccountDeleted()
      onAccountDeleted(null)

      expect(mockReplaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(mockNavigate).not.toHaveBeenCalled()
    })
    it('preserves the confirmation but no longer bypasses unload when replacement throws', async () => {
      mockReplaceLocation.mockImplementationOnce(() => { throw new Error('Navigation blocked') })
      const onAccountDeleted = await getOnAccountDeleted()
      onAccountDeleted(null)

      expect(mockSignOut).not.toHaveBeenCalled()
      expect(mockReplaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(useSessionExpiryStore.getState()).toMatchObject({
        deletionConfirmation: { leaving: false },
      })
      expect(mockNavigate).not.toHaveBeenCalled()
    })

    it("does not leave A's terminal state or replace the page if B takes over during cleanup", async () => {
      const clerk = vi.mocked(useClerk)()
      const accountA = { id: 'userA' } as NonNullable<typeof clerk.user>
      const accountB = { id: 'userB' } as NonNullable<typeof clerk.user>
      const exposedClerk = { ...clerk, user: accountA }
      vi.mocked(useClerk).mockReturnValue(exposedClerk)
      vi.mocked(queryClient.clear).mockImplementationOnce(() => { exposedClerk.user = accountB })

      const onAccountDeleted = await getOnAccountDeleted()
      onAccountDeleted('userA')

      expect(mockReplaceLocation).not.toHaveBeenCalled()
      expect(mockSignOut).not.toHaveBeenCalled()
      expect(useSessionExpiryStore.getState().deletionConfirmation).toBeNull()
    })

  })

  it('router bridge treats same-location navigation as a no-op', () => {
    // The expiry dialog pins its post-re-auth redirect to the current URL so
    // nothing moves; an actual navigate() there would trip the
    // unsaved-changes blocker.
    const originalUrl = window.location.pathname + window.location.search + window.location.hash
    try {
      // An in-app page: a push from the landing page is a replace (next test).
      window.history.replaceState(null, '', '/app/notes/123?tab=all')
      renderWithProbe()
      const props = clerkProviderProps.mock.calls.at(-1)?.[0] as {
        routerPush: (to: string) => void
        routerReplace: (to: string) => void
      }
      const here = window.location.pathname + window.location.search

      props.routerPush(here)
      props.routerReplace(here)
      // Clerk sometimes passes absolute URLs — same-location must match those too.
      props.routerPush(window.location.origin + here)
      expect(mockNavigate).not.toHaveBeenCalled()

      props.routerPush('/app/content')
      expect(mockNavigate).toHaveBeenCalledWith('/app/content')
      // Absolute URLs to a DIFFERENT location navigate path-relative.
      props.routerPush(window.location.origin + '/app/other')
      expect(mockNavigate).toHaveBeenCalledWith('/app/other')
      props.routerReplace('/somewhere')
      expect(mockNavigate).toHaveBeenCalledWith('/somewhere', { replace: true })
    } finally {
      window.history.replaceState(null, '', originalUrl)
    }
  })

  it('router bridge replaces the landing page instead of pushing when Clerk navigates away from it', () => {
    // Clerk navigates to the sign-in redirect before it reports the session,
    // so the landing page cannot replace itself first; a push here would leave
    // /?returnTo=... behind the target and make Back return to the same page.
    const originalUrl = window.location.pathname + window.location.search + window.location.hash
    try {
      window.history.replaceState(null, '', '/?returnTo=%2Fapp%2Fsettings%2Ftokens%3Fx%3D1%23y')
      renderWithProbe()
      const props = clerkProviderProps.mock.calls.at(-1)?.[0] as {
        routerPush: (to: string) => void
      }

      props.routerPush('/app/settings/tokens?x=1#y')
      expect(mockNavigate).toHaveBeenCalledWith('/app/settings/tokens?x=1#y', { replace: true })

      mockNavigate.mockClear()
      props.routerPush(window.location.origin + '/app/settings/tokens?x=1#y')
      expect(mockNavigate).toHaveBeenCalledWith('/app/settings/tokens?x=1#y', { replace: true })
      expect(mockNavigate).toHaveBeenCalledTimes(1)
    } finally {
      window.history.replaceState(null, '', originalUrl)
    }
  })

  it('router bridge handles same-location matching with and without hashes', () => {
    const originalUrl = window.location.pathname + window.location.search + window.location.hash
    try {
      window.history.replaceState(null, '', '/app/settings/tokens?x=1#y')
      renderWithProbe()
      const props = clerkProviderProps.mock.calls.at(-1)?.[0] as {
        routerPush: (to: string) => void
        routerReplace: (to: string) => void
      }

      // Exact match including hash (relative and absolute) is a no-op.
      props.routerPush('/app/settings/tokens?x=1#y')
      props.routerReplace('/app/settings/tokens?x=1#y')
      props.routerPush(window.location.origin + '/app/settings/tokens?x=1#y')
      // Hashless match (e.g. SessionExpiredDialog or a hash-stripped redirect) is also a no-op.
      props.routerPush('/app/settings/tokens?x=1')
      expect(mockNavigate).not.toHaveBeenCalled()

      // Different hash navigates.
      props.routerPush('/app/settings/tokens?x=1#other')
      expect(mockNavigate).toHaveBeenCalledWith('/app/settings/tokens?x=1#other')

      // Adding a hash to an unhashed current URL navigates.
      mockNavigate.mockClear()
      window.history.replaceState(null, '', '/app/settings/tokens?x=1')
      props.routerPush('/app/settings/tokens?x=1#y')
      expect(mockNavigate).toHaveBeenCalledWith('/app/settings/tokens?x=1#y')
    } finally {
      window.history.replaceState(null, '', originalUrl)
    }
  })

  describe('seam bridge (the only module allowed to touch the SDK)', () => {
    it('login({ mode: signup, returnTo }) passes paired forceRedirectUrl and signInForceRedirectUrl', async () => {
      renderWithProbe()
      await userEvent.click(screen.getByRole('button', { name: 'signup-with-return' }))
      expect(mockOpenSignUp).toHaveBeenCalledWith({
        forceRedirectUrl: '/app/save-shared/notes/tok',
        signInForceRedirectUrl: '/app/save-shared/notes/tok',
      })
      expect(mockOpenSignIn).not.toHaveBeenCalled()
    })

    it('login({ mode: login, returnTo }) passes paired forceRedirectUrl and signUpForceRedirectUrl', async () => {
      renderWithProbe()
      await userEvent.click(screen.getByRole('button', { name: 'login-with-return' }))
      expect(mockOpenSignIn).toHaveBeenCalledWith({
        forceRedirectUrl: '/app/settings/tokens?x=1#y',
        signUpForceRedirectUrl: '/app/settings/tokens?x=1#y',
      })
      expect(mockOpenSignUp).not.toHaveBeenCalled()
    })

    it('login({ mode: login, returnTo }) sanitizes an unsafe target to /app/content for both props', async () => {
      renderWithProbe()
      await userEvent.click(screen.getByRole('button', { name: 'login-with-unsafe-return' }))
      expect(mockOpenSignIn).toHaveBeenCalledWith({
        forceRedirectUrl: '/app/content',
        signUpForceRedirectUrl: '/app/content',
      })
    })

    it('login() opens the sign-in modal with no redirect override', async () => {
      // No redirect props: Clerk's modal returns to the page the user signed
      // in from; on `/`, the landing page then redirects into the app.
      renderWithProbe()
      await userEvent.click(screen.getByRole('button', { name: 'default-login' }))
      expect(mockOpenSignIn).toHaveBeenCalledWith({})
      expect(mockOpenSignUp).not.toHaveBeenCalled()
    })

    it('logout() owns ALL teardown: query cache and Clerk sign-out', async () => {
      // The session-expiry path must never do any of this: deliberate logout
      // is the only place state is destroyed.
      renderWithProbe()
      await userEvent.click(screen.getByRole('button', { name: 'seam-logout' }))
      expect(queryClient.clear).toHaveBeenCalledTimes(1)
      expect(mockSignOut).toHaveBeenCalledWith({
        redirectUrl: window.location.origin,
      })
      expect(getPageSnapshot().closedReason).toBe('signed-out')
      expect(screen.getByText('Signing out...')).toBeInTheDocument()
      await waitFor(() => expect(mockReplaceLocation).toHaveBeenCalledExactlyOnceWith('/'))
    })

    it('status derives userId and userEmail from the Clerk user', () => {
      renderWithProbe()
      // Values deliberately differ from the global stub ('test-user-id' /
      // 'test-user@example.com') so this cannot pass against the mock.
      expect(screen.getByTestId('user-id').textContent).toBe('user_clerk123')
      expect(screen.getByTestId('user-email').textContent).toBe('real@example.com')
      expect(screen.getByTestId('is-authenticated').textContent).toBe('true')
      expect(screen.getByTestId('is-loading').textContent).toBe('false')
    })

    it('reports loading until Clerk has loaded', () => {
      vi.mocked(useAuth).mockReturnValue({
        isLoaded: false,
        isSignedIn: undefined,
        userId: undefined,
        getToken: mockGetToken,
      } as unknown as ReturnType<typeof useAuth>)
      vi.mocked(useUser).mockReturnValue({
        user: null,
      } as unknown as ReturnType<typeof useUser>)
      renderWithProbe()
      expect(screen.getByTestId('is-loading').textContent).toBe('true')
      expect(screen.getByTestId('is-authenticated').textContent).toBe('false')
    })

    it('surfaces a hard init failure as an error, with loading forced off', () => {
      // clerk.status === 'error' must reach ProtectedRoute's recovery screen;
      // isLoading forced false so the loading branch cannot mask it (isLoaded
      // never becomes true on a failed init).
      vi.mocked(useAuth).mockReturnValue({
        isLoaded: false,
        isSignedIn: undefined,
        userId: undefined,
        getToken: mockGetToken,
      } as unknown as ReturnType<typeof useAuth>)
      vi.mocked(useUser).mockReturnValue({ user: null } as unknown as ReturnType<typeof useUser>)
      vi.mocked(useClerk).mockReturnValue({
        openSignIn: mockOpenSignIn,
        openSignUp: mockOpenSignUp,
        signOut: mockSignOut,
        status: 'error',
      } as unknown as ReturnType<typeof useClerk>)
      renderWithProbe()
      expect(screen.getByTestId('is-loading').textContent).toBe('false')
      expect(screen.getByTestId('error').textContent).toContain('failed to load')
    })

    it("treats 'degraded' as non-fatal — the app still functions", () => {
      vi.mocked(useClerk).mockReturnValue({
        openSignIn: mockOpenSignIn,
        openSignUp: mockOpenSignUp,
        signOut: mockSignOut,
        status: 'degraded',
      } as unknown as ReturnType<typeof useClerk>)
      renderWithProbe()
      expect(screen.getByTestId('error').textContent).toBe('null')
      expect(screen.getByTestId('is-authenticated').textContent).toBe('true')
    })

    it('dev mode: the seam resolves everywhere with no-op actions', async () => {
      // This property is what let call sites drop their "SDK only in
      // production" isolation wrappers — guard it.
      mockIsDevMode = true
      renderWithProbe()
      expect(screen.getByTestId('is-authenticated').textContent).toBe('true')
      expect(screen.getByTestId('user-id').textContent).toBe('dev-user')
      await userEvent.click(screen.getByRole('button', { name: 'default-login' }))
      await userEvent.click(screen.getByRole('button', { name: 'seam-logout' }))
      expect(mockOpenSignIn).not.toHaveBeenCalled()
      expect(mockSignOut).not.toHaveBeenCalled()
    })
  })
})
