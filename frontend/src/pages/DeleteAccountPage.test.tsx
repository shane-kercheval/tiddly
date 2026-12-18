import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ClerkInstanceContext, UserContext } from '@clerk/shared/react'
import { ClerkAPIResponseError } from '@clerk/shared/error'
import type { useUser } from '@clerk/clerk-react'
import type { ComponentProps, ReactNode } from 'react'
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { AuthProvider } from '../components/AuthProvider'
import { ProtectedRoute } from '../components/ProtectedRoute'
import { queryClient } from '../queryClient'
import { api, setupAuthInterceptor } from '../services/api'
import { useAIStore } from '../stores/aiStore'
import { isLeavingDeletedAccount, useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { useDeletionAttemptStore } from '../utils/accountDeletionAttempt'
import { accountDeletionEvidence } from '../utils/accountDeletionSignals'
import { setPageOwnerForTests } from '../utils/pageSession'
import { readReadingMode, writeReadingMode } from '../utils/readingModeCache'
import { aiConfigRows, storedAIConfig } from '../test/aiConfigStorage'
import { AccountDeleted } from './AccountDeleted'
import { DeleteAccountPage } from './DeleteAccountPage'

type UserResource = NonNullable<ReturnType<typeof useUser>['user']>

let mockDevMode: boolean
let renderedUser: UserResource | null
let sessionId: string
const logout = vi.fn()
const replaceLocation = vi.fn()
const getToken = async (): Promise<null> => null
vi.mock('../utils/replaceLocation', () => ({ replaceLocation: (url: string) => replaceLocation(url) }))

vi.mock('../config', () => ({
  get isDevMode() { return mockDevMode },
  config: { apiUrl: 'http://localhost:8000', clerk: { publishableKey: '' } },
}))

vi.mock('@clerk/clerk-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@clerk/clerk-react')>()),
  ClerkProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: renderedUser !== null,
    sessionId: renderedUser ? sessionId : null,
    userId: renderedUser?.id ?? null,
    getToken,
  }),
}))
vi.mock('../hooks/useAuthActions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/useAuthActions')>()),
  useAuthActions: () => ({ logout }),
}))
vi.mock('../hooks/useAuthStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/useAuthStatus')>()),
  useAuthStatus: () => ({
    isAuthenticated: renderedUser !== null,
    isLoading: false,
    error: null,
    userId: renderedUser?.id ?? null,
    userEmail: renderedUser?.primaryEmailAddress?.emailAddress ?? null,
  }),
}))

function fixtureUser(id: string, emailAddress: string, options: Partial<UserResource> = {}): UserResource {
  return {
    id,
    primaryEmailAddress: { emailAddress },
    emailAddresses: [{ emailAddress }],
    externalAccounts: [],
    passwordEnabled: false,
    delete: vi.fn(async () => {
      if (clerk.user?.id === id) switchIdentity(null)
    }),
    ...options,
  } as UserResource
}

interface ReverificationPrompt {
  afterVerification: () => void
  afterVerificationCancelled: () => void
}

const openVerification = vi.fn<(prompt: ReverificationPrompt) => void>()
const signOut = vi.fn().mockResolvedValue(undefined)
const draftKey = 'tiddly:u:userA:draft:note:fixture'
type IdentityListener = (resources: { user: UserResource | null }) => void
const identityListeners = new Set<IdentityListener>()
const clerk = {
  user: null as UserResource | null,
  client: { signedInSessions: [] } as { signedInSessions: { user: UserResource }[] } | undefined,
  __internal_openReverification: openVerification,
  signOut,
  addListener: (listener: IdentityListener): (() => void) => {
    identityListeners.add(listener)
    return () => { identityListeners.delete(listener) }
  },
}

function switchIdentity(user: UserResource | null, signedInUsers = user ? [user] : []): void {
  clerk.user = user
  if (clerk.client) clerk.client.signedInSessions = signedInUsers.map((signedInUser) => ({ user: signedInUser }))
  renderedUser = user
  for (const listener of identityListeners) listener({ user })
}
type ClerkContextValue = NonNullable<ComponentProps<typeof ClerkInstanceContext.Provider>['value']>

function WithClerk({ children }: { children: ReactNode }): ReactNode {
  // Feed the installed hook its context without loading the Clerk browser bundle.
  return (
    <ClerkInstanceContext.Provider value={{ value: clerk as unknown as ClerkContextValue['value'] }}>
      <UserContext.Provider value={{ value: renderedUser }}>
        {children}
      </UserContext.Provider>
    </ClerkInstanceContext.Provider>
  )
}

function LocationProbe(): ReactNode {
  return <span data-testid="path">{useLocation().pathname}</span>
}

function memoryTree(): ReactNode {
  return (
    <WithClerk>
      <MemoryRouter initialEntries={['/app/delete-account']}>
        <LocationProbe />
        <Routes>
          <Route element={<ProtectedRoute />}>
            <Route path="/app/delete-account" element={<DeleteAccountPage />} />
          </Route>
          <Route path="/account-deleted" element={<AccountDeleted />} />
          <Route path="/app/settings/account" element={<div>Account settings</div>} />
          <Route path="/privacy" element={<div>Privacy Policy page</div>} />
          <Route path="/" element={<div>Home</div>} />
        </Routes>
      </MemoryRouter>
    </WithClerk>
  )
}

function dataRouter(): ReturnType<typeof createMemoryRouter> {
  return createMemoryRouter([
    {
      element: <ProtectedRoute />,
      children: [{ path: '/app/delete-account', element: <DeleteAccountPage /> }],
    },
    { path: '/account-deleted', element: <AccountDeleted /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/app/delete-account'] })
}

function confirmationInput(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Type DELETE to confirm' })
}

function form(): HTMLFormElement {
  const element = confirmationInput().closest('form')
  if (!element) throw new Error('No confirmation form')
  return element
}

function confirmWith(word = 'DELETE'): void {
  fireEvent.change(confirmationInput(), { target: { value: word } })
  fireEvent.submit(form())
}

function holdDelete(user: UserResource): () => void {
  let resolveDelete!: () => void
  vi.mocked(user.delete).mockImplementationOnce(() => new Promise<void>((resolve) => {
    resolveDelete = resolve
  }))
  return () => {
    if (clerk.user?.id === user.id) switchIdentity(null)
    resolveDelete()
  }
}

function clerkError(code: string, message: string, status = 403): ClerkAPIResponseError {
  return new ClerkAPIResponseError(message, {
    status,
    data: [{ code, message, long_message: message }],
  })
}

async function triggerVerification(user: UserResource): Promise<ReverificationPrompt> {
  vi.mocked(user.delete).mockRejectedValueOnce(clerkError(
    'session_reverification_required', 'Verify your session.',
  ))
  confirmWith()
  await waitFor(() => expect(openVerification).toHaveBeenCalledOnce())
  const prompt = openVerification.mock.calls[0]?.[0]
  if (!prompt) throw new Error('No reverification prompt')
  return prompt
}

describe('DeleteAccountPage', () => {
  let accountA: UserResource
  let clearQueryCache: MockInstance<() => void>

  beforeEach(() => {
    vi.clearAllMocks()
    signOut.mockReset().mockResolvedValue(undefined)
    replaceLocation.mockReset()
    mockDevMode = false
    accountA = fixtureUser('userA', 'alice@example.com')
    clerk.user = accountA
    clerk.client = { signedInSessions: [{ user: accountA }] }
    renderedUser = accountA
    sessionId = 'original-session'
    useSessionExpiryStore.setState(useSessionExpiryStore.getInitialState(), true)
    useDeletionAttemptStore.setState(useDeletionAttemptStore.getInitialState(), true)
    clearQueryCache = vi.spyOn(queryClient, 'clear')
    setPageOwnerForTests('userA')
  })

  afterEach(() => {
    window.dispatchEvent(new Event('pagehide'))
    vi.restoreAllMocks()
    vi.useRealTimers()
    identityListeners.clear()
    useAIStore.getState().clearAllKeys()
    localStorage.clear()
  })

  function expectNoTeardown(path?: string): void {
    expect(useSessionExpiryStore.getState()).toMatchObject({
      deletionConfirmation: null, deliberateLogout: false, deletionPending: false,
    })
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(path ?? screen.getByTestId('path').textContent).toBe('/app/delete-account')
  }

  it('refuses an empty or incorrect word, including a direct form submission', () => {
    render(memoryTree())
    const button = screen.getByRole('button', { name: 'Delete account' })
    expect(button).toBeDisabled()
    fireEvent.submit(form())
    expect(accountA.delete).not.toHaveBeenCalled()
    confirmWith('WRONG')
    expect(button).toBeDisabled()
    expect(accountA.delete).not.toHaveBeenCalled()
    expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
  })

  it.each([
    { label: 'switching from A to B', next: 'userB' },
    { label: 'signing out and returning as A', next: 'userA' },
  ])('requires fresh confirmation after $label', ({ next }) => {
    const { rerender } = render(memoryTree())
    fireEvent.change(confirmationInput(), { target: { value: 'DELETE' } })
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeEnabled()

    const nextAccount = next === 'userA' ? accountA : fixtureUser('userB', 'bob@example.com')
    if (next === 'userA') {
      switchIdentity(null)
      rerender(memoryTree())
    }
    switchIdentity(nextAccount)
    rerender(memoryTree())

    expect(confirmationInput()).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeDisabled()
    fireEvent.submit(form())
    expect(nextAccount.delete).not.toHaveBeenCalled()
  })

  it('disables the Account settings link until the attempt settles', async () => {
    let refuse!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject }))
    localStorage.setItem(draftKey, 'draft')
    render(memoryTree())
    expect(screen.getByRole('link', { name: 'Back to Account settings' })).toBeInTheDocument()
    confirmWith()
    const back = screen.getByRole('link', { name: 'Back to Account settings' })
    expect(back).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(back)
    expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
    await act(async () => refuse(clerkError('too_many_requests', 'Too many requests.', 429)))
    expect(screen.getByRole('alert')).toHaveTextContent('Too many requests.')
    fireEvent.click(screen.getByRole('link', { name: 'Back to Account settings' }))
    expect(screen.getByTestId('path')).toHaveTextContent('/app/settings/account')
    expect(localStorage.getItem(draftKey)).toBe('draft')
  })

  it('accepts trimmed, mixed-case confirmation and calls delete once for two submissions', async () => {
    const resolve = holdDelete(accountA)
    render(memoryTree())
    fireEvent.change(confirmationInput(), { target: { value: ' dElEtE ' } })
    const button = screen.getByRole('button', { name: 'Delete account' })
    expect(button).toBeEnabled()
    const submit = form()
    act(() => {
      fireEvent.click(button)
      fireEvent.submit(submit)
    })
    expect(accountA.delete).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Deleting account...' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Deleting account...')
    await act(async () => resolve())
  })

  it('records the target and holds the route before calling Clerk', async () => {
    const expiryAtDelete = vi.fn()
    vi.mocked(accountA.delete).mockImplementationOnce(async () => {
      const { deletionPending, deletingUserId } = useSessionExpiryStore.getState()
      expiryAtDelete(deletionPending, deletingUserId)
      switchIdentity(null)
    })
    render(memoryTree())
    confirmWith()
    expect(expiryAtDelete).toHaveBeenCalledExactlyOnceWith(true, 'userA')
    await waitFor(() => expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted'))
  })

  it('clears local account data and replaces the deletion page on success', async () => {
    queryClient.setQueryData(['account-a'], 'cached')
    useAIStore.getState().setApiKey('suggestions', 'fixture-key')
    localStorage.setItem('tiddly:u:userA:draft:note:fixture', 'draft')
    writeReadingMode('note-fixture', true)
    const router = dataRouter()
    const navigate = vi.spyOn(router, 'navigate')
    const dataAtReplacement = vi.fn()
    replaceLocation.mockImplementationOnce(() => dataAtReplacement(
      queryClient.getQueryData(['account-a']),
      useAIStore.getState().useCaseConfigs.suggestions.apiKey,
      localStorage.getItem(draftKey),
      readReadingMode('note-fixture'),
    ))
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    confirmWith()

    await waitFor(() => expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted'))
    expect(navigate).not.toHaveBeenCalledWith('/account-deleted', expect.anything())
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletingUserId: 'userA' })
    expect(queryClient.getQueryData(['account-a'])).toBeUndefined()
    expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
    expect(localStorage.getItem(draftKey)).toBeNull()
    expect(readReadingMode('note-fixture')).toBe(false)
    expect(dataAtReplacement).toHaveBeenCalledExactlyOnceWith(undefined, null, null, false)
    expect(signOut).not.toHaveBeenCalled()
  })

  it('announces a Clerk API rejection and clears the hold without teardown', async () => {
    vi.mocked(accountA.delete).mockRejectedValueOnce(clerkError('delete_self_disabled', 'Account deletion is disabled.'))
    render(memoryTree())
    confirmWith()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Account deletion is disabled.'))
    expectNoTeardown()
    expect(useSessionExpiryStore.getState().deletingUserId).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeEnabled()
    expect(confirmationInput()).toHaveFocus()
  })

  it('blocks a second deletion when the same account returns before the request settles', async () => {
    let refuse!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject }))
    const router = dataRouter()
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    confirmWith()
    expect(accountA.delete).toHaveBeenCalledOnce()

    try {
      await act(async () => router.navigate('/'))
      expect(screen.getByText('Home')).toBeInTheDocument()
      await act(async () => router.navigate('/app/delete-account'))
      confirmWith()
      expect(accountA.delete).toHaveBeenCalledOnce()
      expect(screen.getByRole('button', { name: 'Deleting account...' })).toBeDisabled()
    } finally {
      await act(async () => refuse(clerkError('delete_self_disabled', 'Account deletion is disabled.')))
    }
    expect(screen.getByRole('alert')).toHaveTextContent('Account deletion is disabled.')
    expect(confirmationInput()).toHaveFocus()
    expect(confirmationInput()).toBeEnabled()
    await act(async () => confirmWith())
    expect(accountA.delete).toHaveBeenCalledTimes(2)
  })

  it('shows a refusal when the user returns after the deletion request settles', async () => {
    let refuse!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject }))
    const router = dataRouter()
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    confirmWith()

    await act(async () => router.navigate('/'))
    await act(async () => refuse(clerkError('delete_self_disabled', 'Account deletion is disabled.')))
    await act(async () => router.navigate('/app/delete-account'))

    expect(screen.getByRole('alert')).toHaveTextContent('Account deletion is disabled.')
    expect(confirmationInput()).toHaveFocus()
    expect(confirmationInput()).toBeEnabled()
    expectNoTeardown(router.state.location.pathname)
  })

  it('does not show a late refusal when Clerk has signed out but the form still shows the old account', async () => {
    let refuse!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject }))
    render(memoryTree())
    confirmWith()

    await act(async () => {
      // Clerk updates the live user before React commits the user context.
      clerk.user = null
      for (const listener of identityListeners) listener({ user: null })
      refuse(clerkError('delete_self_disabled', 'Account deletion is disabled.'))
    })

    expect(screen.getByText('alice@example.com')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    expectNoTeardown()
  })

  it.each([true, false])('cleans up when Clerk confirms after leaving the page (returns: %s)', async (returns) => {
    vi.useFakeTimers()
    let resolveDelete!: () => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise<void>((resolve) => { resolveDelete = resolve }))
    localStorage.setItem(draftKey, 'draft')
    useAIStore.getState().setApiKey('suggestions', 'fixture-key')
    const router = dataRouter()
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    confirmWith()

    await act(async () => router.navigate('/'))
    expect(screen.getByText('Home')).toBeInTheDocument()
    if (returns) {
      await act(async () => router.navigate('/app/delete-account'))
      expect(screen.getByRole('button', { name: 'Deleting account...' })).toBeDisabled()
    }
    await act(async () => resolveDelete())
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(localStorage.getItem(draftKey)).toBe('draft')
    await act(async () => {
      setTimeout(() => switchIdentity(null), 20)
      await vi.advanceTimersByTimeAsync(20)
    })

    expect(accountA.delete).toHaveBeenCalledOnce()
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
    expect(clearQueryCache).toHaveBeenCalledOnce()
    expect(localStorage.getItem(draftKey)).toBeNull()
    expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
  })

  it('accepts backend evidence after an ambiguous Clerk response on another route', async () => {
    vi.useFakeTimers()
    let resolveDelete!: () => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise<void>((resolve) => { resolveDelete = resolve }))
    const router = dataRouter()
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    confirmWith()

    await act(async () => router.navigate('/'))
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await act(async () => resolveDelete())
    expect(replaceLocation).not.toHaveBeenCalled()

    await act(async () => {
      setTimeout(() => accountDeletionEvidence.publish('userA'), 20)
      await vi.advanceTimersByTimeAsync(20)
    })
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
  })

  it('does not call a resolved deletion successful while Clerk still holds A', async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockResolvedValueOnce(undefined)
    localStorage.setItem('tiddly:u:userA:draft:note:fixture', 'draft')
    render(memoryTree())
    confirmWith()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })

    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Reload the Delete account page' })).toHaveAttribute('href', '/app/delete-account')
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(localStorage.getItem('tiddly:u:userA:draft:note:fixture')).toBe('draft')
    expect(signOut).not.toHaveBeenCalled()
    expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: true, deletingUserId: 'userA' })
  })

  it('does not confirm a resolved deletion if local sign-out clears the user but Clerk still lists the session', async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockResolvedValueOnce(undefined)
    localStorage.setItem(draftKey, 'draft')
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => {})

    await act(async () => {
      switchIdentity(null, [accountA])
      rerender(memoryTree())
      await vi.advanceTimersByTimeAsync(2000)
    })

    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(localStorage.getItem(draftKey)).toBe('draft')
  })

  it('waits for Clerk to drop A after the deletion response resolves', async () => {
    const { rerender } = render(memoryTree())
    vi.mocked(accountA.delete).mockResolvedValueOnce(undefined)
    confirmWith()
    await act(async () => {})
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(useSessionExpiryStore.getState().deletionPending).toBe(true)

    await act(async () => {
      switchIdentity(null)
      rerender(memoryTree())
    })
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
    expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
  })

  it.each([false, true])('shows unknown transport outcome without teardown or expiry (signed out: %s)', async (signedOut) => {
    vi.useFakeTimers()
    let reject!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    localStorage.setItem(draftKey, 'draft')
    const { rerender, unmount } = render(memoryTree())
    const expired: boolean[] = []
    const unsubscribe = useSessionExpiryStore.subscribe((state) => expired.push(state.expired))
    try {
      confirmWith()
      if (signedOut) {
        act(() => {
          switchIdentity(null)
          rerender(memoryTree())
        })
      }
      await act(async () => {
        reject(new Error('Offline'))
        await vi.advanceTimersByTimeAsync(3000)
      })
      expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
      expect(screen.getByText(/A sign-in prompt only means this browser is signed out/)).toBeInTheDocument()
      expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
      expect(localStorage.getItem(draftKey)).toBe('draft')
      expect(clearQueryCache).not.toHaveBeenCalled()
      expect(signOut).not.toHaveBeenCalled()
      expect(expired).not.toContain(true)
      expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: true, deletingUserId: 'userA' })
      await act(async () => unmount())
      expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, deletingUserId: null })
    } finally {
      unsubscribe()
    }
  })

  it('uses a matching backend deletion response when the Clerk response is lost', async () => {
    let reject!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    setPageOwnerForTests('userA')
    const eject = setupAuthInterceptor(async () => `fixture.${btoa(JSON.stringify({ sub: 'userA' }))}.fixture`, vi.fn(), () => 'userA')
    try {
      render(memoryTree())
      confirmWith()
      await act(async () => {
        await expect(api.get('/fixture', {
          adapter: async (config) => { throw { config, response: { status: 401, data: { error_code: 'account_deleted' } } } },
        })).rejects.toMatchObject({ response: { status: 401 } })
        reject(new Error('Response lost'))
      })

      expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(clearQueryCache).toHaveBeenCalledOnce()
      expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
    } finally {
      eject()
    }
  })

  it('does not start a deletion while the browser reports offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    localStorage.setItem(draftKey, 'draft')
    render(memoryTree())
    confirmWith()

    expect(accountA.delete).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(
      "You're offline. Reconnect to the internet before deleting your account.",
    ))
    expect(confirmationInput()).toHaveFocus()
    expectNoTeardown()
    expect(localStorage.getItem(draftKey)).toBe('draft')
  })

  it.each(['offline', 'zero RTT', 'zero downlink', 'webdriver', 'bot agent'])(
    'confirms deletion when Clerk drops the account despite the browser signal (%s)',
    async (condition) => {
      vi.useFakeTimers()
      let resolve!: () => void
      vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise<void>((done) => { resolve = done }))
      localStorage.setItem(draftKey, 'draft')
      const { rerender } = render(memoryTree())
      confirmWith()

      vi.spyOn(window, 'navigator', 'get').mockReturnValue(Object.create(window.navigator, {
        onLine: { value: condition !== 'offline' },
        webdriver: { value: condition === 'webdriver' },
        userAgent: { value: condition === 'bot agent' ? 'Google-Read-Aloud' : '' },
        connection: {
          value: { rtt: condition === 'zero RTT' ? 0 : 1, downlink: condition === 'zero downlink' ? 0 : 1 },
        },
      }))
      await act(async () => resolve())
      await act(async () => {
        switchIdentity(null)
        rerender(memoryTree())
      })

      expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(screen.queryByRole('heading', { name: 'Deletion could not be confirmed' })).not.toBeInTheDocument()
      expect(localStorage.getItem(draftKey)).toBeNull()
      expect(clearQueryCache).toHaveBeenCalledOnce()
      expect(signOut).not.toHaveBeenCalled()
    },
  )

  it('does not treat a missing Clerk client as proof the target session is gone', async () => {
    vi.useFakeTimers()
    const resolve = holdDelete(accountA)
    localStorage.setItem(draftKey, 'draft')
    render(memoryTree())
    confirmWith()

    await act(async () => {
      clerk.client = undefined
      resolve()
      await vi.advanceTimersByTimeAsync(3000)
    })

    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
    expect(localStorage.getItem(draftKey)).toBe('draft')
  })

  it("keeps B's form and draft if Clerk is configured to allow overlapping sessions", async () => {
    vi.useFakeTimers()
    const resolve = holdDelete(accountA)
    localStorage.setItem(draftKey, 'draft')
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => {
      const accountB = fixtureUser('userB', 'bob@example.com')
      switchIdentity(accountB)
      // Defend against a Clerk configuration that allows overlapping sessions.
      clerk.client = { signedInSessions: [{ user: accountA }, { user: accountB }] }
      rerender(memoryTree())
      resolve()
      await vi.advanceTimersByTimeAsync(3000)
    })

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.getByText('bob@example.com')).toBeInTheDocument()
    expect(confirmationInput()).toHaveValue('')
    expect(screen.queryByRole('heading', { name: 'Deletion could not be confirmed' })).not.toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, deletingUserId: null })
    expect(localStorage.getItem(draftKey)).toBe('draft')
  })

  it("replaces A's recovery message with B's form without carrying over A's result", async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockRejectedValueOnce(new Error('Response lost'))
    localStorage.setItem(draftKey, 'draft')
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()

    await act(async () => {
      switchIdentity(fixtureUser('userB', 'bob@example.com'))
      rerender(memoryTree())
    })

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.getByText('bob@example.com')).toBeInTheDocument()
    expect(confirmationInput()).toHaveValue('')
    expect(screen.getByRole('link', { name: 'Back to Account settings' })).toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
    expect(localStorage.getItem(draftKey)).toBe('draft')
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, deletingUserId: null })
  })

  it.each([
    { showRecovery: false, status: 503 },
    { showRecovery: true, status: 503 },
    { showRecovery: true, status: 0 },
  ])('accepts backend confirmation after Clerk rejects (status: $status, recovery visible: $showRecovery)', async ({ showRecovery, status }) => {
    vi.useFakeTimers()
    let reject!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    localStorage.setItem(draftKey, 'draft')
    setPageOwnerForTests('userA')
    const eject = setupAuthInterceptor(async () => `fixture.${btoa(JSON.stringify({ sub: 'userA' }))}.fixture`, vi.fn(), () => 'userA')
    try {
      render(memoryTree())
      confirmWith()
      await act(async () => {
        reject(status === 503 ? clerkError('service_unavailable', 'Service unavailable.', 503) : new Error('Response lost'))
        if (showRecovery) await vi.advanceTimersByTimeAsync(3000)
      })

      expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
      expect(localStorage.getItem(draftKey)).toBe('draft')
      expect(screen.queryByText(/Please try again|Service unavailable/)).not.toBeInTheDocument()
      if (showRecovery) {
        expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeInTheDocument()
      } else {
        expect(screen.getByRole('button', { name: 'Deleting account...' })).toBeDisabled()
        expect(confirmationInput()).toHaveValue('')
      }

      await act(async () => {
        await expect(api.get('/fixture', {
          adapter: async (config) => { throw { config, response: { status: 401, data: { error_code: 'account_deleted' } } } },
        })).rejects.toMatchObject({ response: { status: 401 } })
        await vi.advanceTimersByTimeAsync(100)
      })

      expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(localStorage.getItem(draftKey)).toBeNull()
      expect(clearQueryCache).toHaveBeenCalledOnce()
    } finally {
      eject()
    }
  })

  it('does not open verification on another page after the attempt is invalidated', async () => {
    let reject!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    localStorage.setItem(draftKey, 'draft')
    const router = dataRouter()
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    confirmWith()
    await act(async () => router.navigate('/'))
    await act(async () => reject(clerkError('session_reverification_required', 'Verify your session.')))

    expect(router.state.location.pathname).toBe('/')
    expect(openVerification).not.toHaveBeenCalled()
    expect(accountA.delete).toHaveBeenCalledOnce()
    expect(localStorage.getItem(draftKey)).toBe('draft')
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, deletingUserId: null })
  })

  it('releases the hold when leaving an open verification prompt and ignores late verification', async () => {
    const router = dataRouter()
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    const prompt = await triggerVerification(accountA)

    await act(async () => router.navigate('/'))
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, deletingUserId: null })

    await act(async () => router.navigate('/app/delete-account'))
    expect(screen.getByRole('status')).toHaveTextContent('Verification was canceled. Your account was not deleted.')
    expect(confirmationInput()).toBeEnabled()

    await act(async () => prompt.afterVerification())
    expect(accountA.delete).toHaveBeenCalledOnce()
    expect(replaceLocation).not.toHaveBeenCalled()
  })

  it('opens Clerk reverification and retries even if React no longer has the user', async () => {
    const { rerender } = render(memoryTree())
    const prompt = await triggerVerification(accountA)
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    expect(useSessionExpiryStore.getState().deletionPending).toBe(true)
    renderedUser = null
    rerender(memoryTree())
    await act(async () => prompt.afterVerification())
    expect(accountA.delete).toHaveBeenCalledTimes(2)
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
  })

  it('clears the hold when Clerk reverification is canceled', async () => {
    render(memoryTree())
    const prompt = await triggerVerification(accountA)
    await act(async () => prompt.afterVerificationCancelled())
    expect(screen.getByRole('status')).toHaveTextContent('Verification was canceled. Your account was not deleted.')
    expect(confirmationInput()).toHaveFocus()
    expectNoTeardown()
    expect(useSessionExpiryStore.getState().deletingUserId).toBeNull()
    expect(accountA.delete).toHaveBeenCalledOnce()
  })

  it('treats the resolved Clerk error from a second verification requirement as failure', async () => {
    render(memoryTree())
    const prompt = await triggerVerification(accountA)
    vi.mocked(accountA.delete).mockRejectedValueOnce(clerkError(
      'session_reverification_required', 'Verify your session again.',
    ))
    await act(async () => prompt.afterVerification())
    expect(screen.getByRole('alert')).toHaveTextContent('Could not verify your identity. Please try again.')
    expect(confirmationInput()).toHaveFocus()
    expectNoTeardown()
    expect(useSessionExpiryStore.getState().deletingUserId).toBeNull()
    expect(accountA.delete).toHaveBeenCalledTimes(2)
    expect(openVerification).toHaveBeenCalledOnce()
  })

  it('does not retry Clerk deletion if another account is active after reverification', async () => {
    const { rerender } = render(memoryTree())
    const prompt = await triggerVerification(accountA)
    const accountB = fixtureUser('userB', 'bob@example.com')
    await act(async () => {
      switchIdentity(accountB)
      rerender(memoryTree())
      prompt.afterVerification()
    })
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.getByText('bob@example.com')).toBeInTheDocument()
    expectNoTeardown()
    expect(useSessionExpiryStore.getState().deletingUserId).toBeNull()
    expect(accountA.delete).toHaveBeenCalledOnce()
    expect(accountB.delete).not.toHaveBeenCalled()
  })

  it('releases a verification with no callbacks on identity loss and ignores a late completion', async () => {
    const { rerender } = render(memoryTree())
    const prompt = await triggerVerification(accountA)

    await act(async () => {
      switchIdentity(null)
      rerender(memoryTree())
    })
    expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
    expect(screen.queryByRole('button', { name: 'Deleting account...' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'You were signed out before verification finished. Reload this page to check your account.',
    )

    switchIdentity(accountA)
    rerender(memoryTree())
    await act(async () => prompt.afterVerification())
    expect(accountA.delete).toHaveBeenCalledOnce()
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
  })

  it('keeps the interrupted verification message through signed-out updates until a new sign-in', async () => {
    const message = 'You were signed out before verification finished. Reload this page to check your account.'
    const tree = (): ReactNode => (
      <WithClerk>
        <MemoryRouter initialEntries={['/app/delete-account']}>
          <AuthProvider>
            <DeleteAccountPage />
          </AuthProvider>
        </MemoryRouter>
      </WithClerk>
    )
    const { rerender } = render(tree())
    await triggerVerification(accountA)

    await act(async () => {
      switchIdentity(null)
      rerender(tree())
    })
    expect(screen.getByRole('status')).toHaveTextContent(message)

    act(() => switchIdentity(null))
    expect(screen.getByRole('status')).toHaveTextContent(message)

    act(() => {
      sessionId = 'fresh-session'
      switchIdentity(accountA)
      rerender(tree())
    })
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(confirmationInput()).toBeEnabled()
  })

  describe('when another account arrives on the page', () => {
    function boundaryTree(): ReactNode {
      return (
        <WithClerk>
          <MemoryRouter initialEntries={['/app/delete-account']}>
            <AuthProvider>
              <LocationProbe />
              <Routes>
                <Route element={<ProtectedRoute />}>
                  <Route path="/app/delete-account" element={<DeleteAccountPage />} />
                </Route>
                <Route path="/account-deleted" element={<AccountDeleted />} />
              </Routes>
            </AuthProvider>
          </MemoryRouter>
        </WithClerk>
      )
    }

    /** A's draft stays until A's deletion is confirmed, which removes it even after B took over. */
    function expectClosedForBWithoutTeardown(aDraft: 'stored' | 'removed' = 'stored'): void {
      expect(screen.getByText('Switching accounts...')).toBeInTheDocument()
      expect(screen.queryByText('alice@example.com')).not.toBeInTheDocument()
      expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument()
      expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/app/content')
      expect(signOut).not.toHaveBeenCalled()
      expect(localStorage.getItem(draftKey)).toBe(aDraft === 'stored' ? 'draft' : null)
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('key-of-userA')
      expect(useSessionExpiryStore.getState().deletionConfirmation).toBeNull()
    }

    beforeEach(() => {
      localStorage.setItem(draftKey, 'draft')
      useAIStore.getState().setApiKey('suggestions', 'key-of-userA')
    })

    it("closes the page and sends B to /app/content while A's deletion is pending", async () => {
      const storedAIOfB = storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'key-of-userB', model: null } }))
      localStorage.setItem('tiddly:u:userB:draft:note:fixture', 'draft of userB')
      localStorage.setItem('tiddly:u:userB:ai-config', storedAIOfB)
      const resolveDelete = holdDelete(accountA)
      const { rerender } = render(boundaryTree())
      confirmWith()
      await waitFor(() => expect(useSessionExpiryStore.getState().deletionPending).toBe(true))

      await act(async () => {
        switchIdentity(fixtureUser('userB', 'bob@example.com'))
        rerender(boundaryTree())
      })
      expectClosedForBWithoutTeardown()

      await act(async () => { resolveDelete() })
      expectClosedForBWithoutTeardown('removed')
      expect(localStorage.getItem('tiddly:u:userB:draft:note:fixture')).toBe('draft of userB')
      expect(localStorage.getItem('tiddly:u:userB:ai-config')).toBe(storedAIOfB)
    })

    it("closes the page and sends B to /app/content while A's recovery screen is showing", async () => {
      vi.useFakeTimers()
      vi.mocked(accountA.delete).mockRejectedValueOnce(new Error('Response lost'))
      const { rerender } = render(boundaryTree())
      confirmWith()
      await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
      expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()

      await act(async () => {
        switchIdentity(fixtureUser('userB', 'bob@example.com'))
        rerender(boundaryTree())
      })

      expect(screen.queryByRole('heading', { name: 'Deletion could not be confirmed' })).not.toBeInTheDocument()
      expectClosedForBWithoutTeardown()
    })
  })

  it("keeps B's expiry and parked work if B took over and signed out before A's deletion settled", async () => {
    const resolve = holdDelete(accountA)
    const { rerender } = render(memoryTree())
    confirmWith()
    const accountB = fixtureUser('userB', 'bob@example.com')
    switchIdentity(accountB)
    rerender(memoryTree())
    const parked = useSessionExpiryStore.getState().parkRequest(vi.fn().mockResolvedValue('saved'), new Error('401'), 'userB')
    void parked.catch(() => {})
    switchIdentity(null)
    rerender(memoryTree())

    await act(async () => resolve())
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
    expect(useSessionExpiryStore.getState()).toMatchObject({ expired: true, deletionPending: false, deletingUserId: 'userA' })
    expect(useSessionExpiryStore.getState().pending).toHaveLength(1)
    expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
    useSessionExpiryStore.getState().resumeAll()
    await expect(parked).resolves.toBe('saved')
  })

  it('observes account takeover even after the deletion page unmounts', async () => {
    const resolve = holdDelete(accountA)
    const router = dataRouter()
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    confirmWith()
    await act(async () => router.navigate('/'))
    expect(screen.getByText('Home')).toBeInTheDocument()

    await act(async () => {
      switchIdentity(fixtureUser('userB', 'bob@example.com'))
      switchIdentity(null)
      resolve()
    })
    expect(router.state.location.pathname).toBe('/')
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, deletingUserId: 'userA' })
    expect(identityListeners.size).toBe(0)
  })

  it("keeps B signed in and does not bypass unload if A's delete succeeds after the switch", async () => {
    const resolve = holdDelete(accountA)
    const router = dataRouter()
    const tree = (): ReactNode => <WithClerk><RouterProvider router={router} /></WithClerk>
    const { rerender } = render(tree())

    confirmWith()
    const accountB = fixtureUser('userB', 'bob@example.com')
    await act(async () => {
      switchIdentity(accountB)
      rerender(tree())
      resolve()
    })

    expect(useSessionExpiryStore.getState()).toMatchObject({
      deletionConfirmation: null, deliberateLogout: false, deletionPending: false, deletingUserId: 'userA',
    })
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(confirmationInput()).toHaveValue('')
    expect(signOut).not.toHaveBeenCalled()
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(isLeavingDeletedAccount()).toBe(false)
    expect(router.state.location.pathname).toBe('/app/delete-account')
  })

  it("removes A's stored entries and leaves B's when A's deletion is confirmed after B took over, without teardown", async () => {
    const storedAI = storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-key', model: null } }))
    localStorage.setItem(draftKey, 'draft')
    localStorage.setItem('tiddly:u:userA:ai-config', storedAI)
    localStorage.setItem('tiddly:u:userB:draft:note:fixture', 'draft of userB')
    localStorage.setItem('tiddly:u:userB:ai-config', storedAI)
    const resolve = holdDelete(accountA)
    const router = dataRouter()
    const tree = (): ReactNode => <WithClerk><RouterProvider router={router} /></WithClerk>
    const { rerender } = render(tree())

    confirmWith()
    await act(async () => {
      switchIdentity(fixtureUser('userB', 'bob@example.com'))
      rerender(tree())
      resolve()
    })

    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, deletingUserId: 'userA' })
    expect(localStorage.getItem(draftKey)).toBeNull()
    expect(localStorage.getItem('tiddly:u:userA:ai-config')).toBeNull()
    expect(localStorage.getItem('tiddly:u:userB:draft:note:fixture')).toBe('draft of userB')
    expect(localStorage.getItem('tiddly:u:userB:ai-config')).toBe(storedAI)
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/app/delete-account')
  })

  it('keeps the route mounted through sign-out and never marks expiry before replacement', async () => {
    const resolve = holdDelete(accountA)
    const { rerender } = render(memoryTree())
    const expired: boolean[] = []
    const unsubscribe = useSessionExpiryStore.subscribe((state) => expired.push(state.expired))
    const expiryAtReplacement = vi.fn()
    replaceLocation.mockImplementationOnce(() => expiryAtReplacement([...expired]))
    try {
      confirmWith()
      switchIdentity(null)
      rerender(memoryTree())
      expect(useSessionExpiryStore.getState().expired).toBe(false)
      expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')

      await act(async () => resolve())
      expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(useSessionExpiryStore.getState()).toMatchObject({
        deletionPending: false, deletingUserId: 'userA',
      })
      expect(expiryAtReplacement.mock.calls[0]?.[0]).not.toContain(true)
    } finally {
      unsubscribe()
    }
  })

  it('finishes the hold when local cleanup throws', async () => {
    clearQueryCache.mockImplementationOnce(() => { throw new Error('Storage blocked') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(memoryTree())
    confirmWith()
    await waitFor(() => expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted'))
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('clear-queries'), 'Error')
    expect(signOut).not.toHaveBeenCalled()
  })

  it('retains the confirmation and releases the hold when document replacement throws', async () => {
    replaceLocation.mockImplementationOnce(() => { throw new Error('Navigation blocked') })
    localStorage.setItem(draftKey, 'draft')
    const router = dataRouter()
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    confirmWith()

    await act(async () => {})
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
    expect(signOut).not.toHaveBeenCalled()
    expect(useSessionExpiryStore.getState()).toMatchObject({
      deletionPending: false, deletionConfirmation: { leaving: false },
    })
    expect(localStorage.getItem(draftKey)).toBeNull()
  })

  it('does not wait on Clerk sign-out after confirmation from the backend', async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise<void>(() => {}))
    signOut.mockReturnValueOnce(new Promise<void>(() => {}))
    setPageOwnerForTests('userA')
    const eject = setupAuthInterceptor(async () => `fixture.${btoa(JSON.stringify({ sub: 'userA' }))}.fixture`, vi.fn(), () => 'userA')
    try {
      render(memoryTree())
      confirmWith()
      await act(async () => {
        await expect(api.get('/fixture', {
          adapter: async (config) => { throw { config, response: { status: 401, data: { error_code: 'account_deleted' } } } },
        })).rejects.toMatchObject({ response: { status: 401 } })
      })
      expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(signOut).not.toHaveBeenCalled()
    } finally {
      await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
      eject()
    }
  })

  it("lets B delete after A could not leave the document and does not bring back A's result", async () => {
    replaceLocation.mockImplementationOnce(() => { throw new Error('Navigation blocked') })
    const router = dataRouter()
    const tree = (): ReactNode => <WithClerk><RouterProvider router={router} /></WithClerk>
    const { rerender } = render(tree())
    confirmWith()
    await act(async () => {})
    expect(useSessionExpiryStore.getState().deletionConfirmation).toEqual({ leaving: false })

    const accountB = fixtureUser('userB', 'bob@example.com')
    await act(async () => {
      switchIdentity(accountB)
      rerender(tree())
    })
    expect(confirmationInput()).toBeEnabled()
    expect(useSessionExpiryStore.getState().deletionConfirmation).toBeNull()
    await act(async () => {
      switchIdentity(null)
      rerender(tree())
    })
    expect(useSessionExpiryStore.getState().deletionConfirmation).toBeNull()
    await act(async () => {
      switchIdentity(accountB)
      rerender(tree())
    })

    await act(async () => confirmWith())
    expect(accountB.delete).toHaveBeenCalledOnce()
    expect(replaceLocation).toHaveBeenCalledTimes(2)
  })

  it('requires a visible account identifier and fresh typing when it loads', async () => {
    accountA.primaryEmailAddress = null
    accountA.emailAddresses = []
    const { rerender } = render(memoryTree())
    await act(async () => confirmWith())
    expect(accountA.delete).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeDisabled()

    await act(async () => {
      switchIdentity(fixtureUser('userA', 'alice@example.com'))
      rerender(memoryTree())
    })
    expect(screen.getByText('alice@example.com')).toBeInTheDocument()
    expect(confirmationInput()).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeDisabled()
    fireEvent.change(confirmationInput(), { target: { value: 'DELETE' } })
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeEnabled()
  })

  it('makes the Privacy Policy link unavailable only while the attempt is active', async () => {
    let refuse!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject }))
    render(memoryTree())
    expect(screen.getByRole('link', { name: /Privacy Policy/ })).toHaveAttribute('href', '/privacy')
    confirmWith()

    try {
      fireEvent.click(screen.getByText(/See the Data Retention section/))
      expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
    } finally {
      await act(async () => {
        refuse(clerkError('delete_self_disabled', 'Account deletion is disabled.'))
      })
    }
    fireEvent.click(screen.getByRole('link', { name: /Privacy Policy/ }))
    expect(screen.getByTestId('path')).toHaveTextContent('/privacy')
  })

  it("does not show an existing account's refusal to the next account", async () => {
    vi.mocked(accountA.delete).mockRejectedValueOnce(clerkError('delete_self_disabled', 'Account deletion is disabled.'))
    const { rerender } = render(memoryTree())
    confirmWith()
    expect(await screen.findByText('Account deletion is disabled.')).toBeInTheDocument()

    await act(async () => {
      switchIdentity(fixtureUser('userB', 'bob@example.com'))
      rerender(memoryTree())
    })
    expect(screen.getByText('bob@example.com')).toBeInTheDocument()
    expect(screen.queryByText('Account deletion is disabled.')).not.toBeInTheDocument()
  })

  it('does not carry an old attempt across successive account switches', async () => {
    vi.useFakeTimers()
    const resolve = holdDelete(accountA)
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => {
      switchIdentity(fixtureUser('userB', 'bob@example.com'))
      rerender(memoryTree())
      resolve()
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(screen.getByRole('status')).toBeEmptyDOMElement()

    await act(async () => {
      switchIdentity(fixtureUser('userC', 'charlie@example.com'))
      rerender(memoryTree())
    })
    expect(screen.getByText('charlie@example.com')).toBeInTheDocument()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(confirmationInput()).toBeEnabled()
  })

  it("does not show A's busy state or disable B's controls while A's request is still pending", async () => {
    const resolve = holdDelete(accountA)
    const { rerender } = render(memoryTree())
    confirmWith()
    try {
      await act(async () => {
        switchIdentity(fixtureUser('userB', 'bob@example.com'))
        rerender(memoryTree())
      })
      expect(screen.getByText('bob@example.com')).toBeInTheDocument()
      expect(screen.queryAllByText('Deleting account...')).toHaveLength(0)
      expect(confirmationInput()).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Not you? Sign out' })).toBeEnabled()
      expect(screen.getByRole('link', { name: 'Back to Account settings' })).toHaveAttribute('href', '/app/settings/account')
    } finally {
      await act(async () => resolve())
    }
  })

  it('stops waiting for evidence immediately when another account takes over', async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockRejectedValueOnce(clerkError('service_unavailable', 'Service unavailable.', 503))
    localStorage.setItem(draftKey, 'draft')
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => {})
    expect(useSessionExpiryStore.getState().deletionPending).toBe(true)

    try {
      await act(async () => {
        switchIdentity(fixtureUser('userB', 'bob@example.com'))
        rerender(memoryTree())
      })
      expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, deletingUserId: null })
      expect(confirmationInput()).toBeEnabled()
      expect(localStorage.getItem(draftKey)).toBe('draft')
      expect(replaceLocation).not.toHaveBeenCalled()
    } finally {
      await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    }
  })

  it('releases the unresolved attempt when the evidence window ends with no page mounted', async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockRejectedValueOnce(clerkError('service_unavailable', 'Service unavailable.', 503))
    localStorage.setItem(draftKey, 'draft')
    const { unmount } = render(memoryTree())
    confirmWith()
    await act(async () => {})
    unmount()

    await act(async () => { await vi.advanceTimersByTimeAsync(1999) })
    expect(useSessionExpiryStore.getState().deletionPending).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, deletingUserId: null })
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(localStorage.getItem(draftKey)).toBe('draft')
  })

  it('does not count Clerk losing the session after the two-second cutoff', async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockResolvedValueOnce(undefined)
    localStorage.setItem(draftKey, 'draft')
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()

    await act(async () => {
      switchIdentity(null)
      rerender(memoryTree())
    })
    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(signOut).not.toHaveBeenCalled()
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(localStorage.getItem(draftKey)).toBe('draft')
  })

  it('does not count Clerk losing A more than two seconds before the deletion resolves', async () => {
    vi.useFakeTimers()
    const resolve = holdDelete(accountA)
    localStorage.setItem(draftKey, 'draft')
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => {
      switchIdentity(null)
      rerender(memoryTree())
      await vi.advanceTimersByTimeAsync(3000)
    })

    await act(async () => {
      resolve()
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(localStorage.getItem(draftKey)).toBe('draft')
  })

  it('times a sign-out from its first signed-out update, not from a repeat', async () => {
    vi.useFakeTimers()
    const resolve = holdDelete(accountA)
    localStorage.setItem(draftKey, 'draft')
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => {
      switchIdentity(null)
      rerender(memoryTree())
      await vi.advanceTimersByTimeAsync(2500)
    })
    await act(async () => {
      switchIdentity(null)
      await vi.advanceTimersByTimeAsync(500)
    })

    await act(async () => {
      resolve()
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(localStorage.getItem(draftKey)).toBe('draft')
  })

  it('counts Clerk losing A within two seconds before the deletion resolves', async () => {
    vi.useFakeTimers()
    const resolve = holdDelete(accountA)
    localStorage.setItem(draftKey, 'draft')
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => {
      switchIdentity(null)
      rerender(memoryTree())
      await vi.advanceTimersByTimeAsync(1000)
    })

    await act(async () => resolve())
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
    expect(localStorage.getItem(draftKey)).toBeNull()
  })

  it('times a sign-out from when A last left Clerk, not from an earlier sign-out A returned from', async () => {
    vi.useFakeTimers()
    const resolve = holdDelete(accountA)
    localStorage.setItem(draftKey, 'draft')
    const { rerender } = render(memoryTree())
    confirmWith()
    await act(async () => {
      switchIdentity(null)
      rerender(memoryTree())
      await vi.advanceTimersByTimeAsync(3000)
    })
    await act(async () => {
      switchIdentity(accountA)
      rerender(memoryTree())
    })

    await act(async () => resolve())
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
    expect(localStorage.getItem(draftKey)).toBeNull()
  })

  it('focuses the unconfirmed heading and announces the outcome when it replaces the form', async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockRejectedValueOnce(new Error('Response lost'))
    render(memoryTree())
    confirmWith()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })

    const heading = screen.getByRole('heading', { name: 'Deletion could not be confirmed' })
    expect({
      focused: document.activeElement === heading,
      announcement: screen.getByRole('alert').textContent,
    }).toMatchObject({ focused: true, announcement: expect.stringContaining('Deletion could not be confirmed') })
  })

  it('announces a definite refusal through an alert that was already mounted', async () => {
    vi.mocked(accountA.delete).mockRejectedValueOnce(clerkError('delete_self_disabled', 'Account deletion is disabled.'))
    render(memoryTree())
    const alert = screen.getByRole('alert')
    expect(alert).toBeEmptyDOMElement()
    confirmWith()

    await waitFor(() => expect(alert).toHaveTextContent('Account deletion is disabled.'))
    expect(screen.getByRole('alert')).toBe(alert)
  })

  it('shows a recovery message when setting up the attempt throws unexpectedly', async () => {
    localStorage.setItem(draftKey, 'draft')
    render(memoryTree())
    vi.spyOn(clerk, 'addListener').mockImplementationOnce(() => { throw new Error('Clerk listener failed') })
    confirmWith()

    expect(await screen.findByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(screen.queryByText(/try again/i)).not.toBeInTheDocument()
    expect(localStorage.getItem(draftKey)).toBe('draft')
    expect(replaceLocation).not.toHaveBeenCalled()
  })

  it.each([null, undefined])('shows an unconfirmed outcome for a Clerk rejection with %s', async (error) => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockRejectedValueOnce(error)
    localStorage.setItem(draftKey, 'draft')
    render(memoryTree())
    confirmWith()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })

    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(screen.queryByText(/try again/i)).not.toBeInTheDocument()
    expect(localStorage.getItem(draftKey)).toBe('draft')
    expect(replaceLocation).not.toHaveBeenCalled()
  })

  it.each([429, 503])('handles a Clerk %s on the retry after reverification', async (status) => {
    localStorage.setItem(draftKey, 'draft')
    render(memoryTree())
    const prompt = await triggerVerification(accountA)
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockRejectedValueOnce(clerkError('retry_failed', 'The retry failed.', status))
    await act(async () => {
      prompt.afterVerification()
      await vi.advanceTimersByTimeAsync(3000)
    })

    if (status === 429) expect(screen.getByRole('alert')).toHaveTextContent('The retry failed.')
    else expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(accountA.delete).toHaveBeenCalledTimes(2)
    expect(localStorage.getItem(draftKey)).toBe('draft')
    expect(replaceLocation).not.toHaveBeenCalled()
  })

  it('ignores backend evidence for B while waiting for evidence for A', async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockResolvedValueOnce(undefined)
    localStorage.setItem(draftKey, 'draft')
    const teardown = vi.fn()
    // B owns the page so the gate sends B's token, and the response handler's own account check is what runs.
    setPageOwnerForTests('userB')
    const eject = setupAuthInterceptor(
      async () => `fixture.${btoa(JSON.stringify({ sub: 'userB' }))}.fixture`, teardown, () => 'userA',
    )
    try {
      render(memoryTree())
      confirmWith()
      await act(async () => {
        await expect(api.get('/fixture', {
          adapter: async (config) => { throw { config, response: { status: 401, data: { error_code: 'account_deleted' } } } },
        })).rejects.toMatchObject({ response: { status: 401 } })
        await vi.advanceTimersByTimeAsync(3000)
      })
      expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
      expect(teardown).not.toHaveBeenCalled()
      expect(replaceLocation).not.toHaveBeenCalled()
      expect(localStorage.getItem(draftKey)).toBe('draft')
    } finally {
      eject()
    }
  })

  it('shows the signed-in account, uses the usual logout, and links to Apple and the policy', () => {
    accountA.primaryEmailAddress = null
    accountA.passwordEnabled = true
    accountA.externalAccounts = [
      { provider: 'google', verification: { status: 'verified' } },
      { provider: 'apple', verification: { status: 'unverified' } },
    ] as UserResource['externalAccounts']
    render(memoryTree())
    expect(screen.getByText('alice@example.com')).toBeInTheDocument()
    expect(screen.getByText('Sign-in method: Google, Email and password')).toBeInTheDocument()
    expect(screen.getByText(/Your Clerk sign-in is deleted immediately and your account cannot be restored\. Our servers begin removing the remaining account data when Clerk notifies them and complete removal from our live systems within 30 days, subject to the exceptions in the Privacy Policy\. We review recorded deletion delivery failures weekly and complete failed deletions by hand\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Apple Support instructions' }))
      .toHaveAttribute('href', 'https://support.apple.com/en-us/102571')
    expect(screen.getByRole('link', { name: 'See the Data Retention section of the Privacy Policy.' }))
      .toHaveAttribute('href', '/privacy')
    fireEvent.click(screen.getByRole('button', { name: 'Not you? Sign out' }))
    expect(logout).toHaveBeenCalledOnce()
  })

  it('reports missing account data before making a deletion request', () => {
    render(
      <ClerkInstanceContext.Provider value={{ value: clerk as unknown as ClerkContextValue['value'] }}>
        <UserContext.Provider value={{ value: null }}>
          <MemoryRouter><DeleteAccountPage /></MemoryRouter>
        </UserContext.Provider>
      </ClerkInstanceContext.Provider>,
    )
    confirmWith()
    expect(screen.getByRole('alert')).toHaveTextContent('Could not read your signed-in account.')
    expect(accountA.delete).not.toHaveBeenCalled()
    expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
  })

  it('does not require Clerk in dev mode', () => {
    mockDevMode = true
    render(<MemoryRouter><DeleteAccountPage /></MemoryRouter>)
    expect(screen.getByText(/there is no account to delete/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeInTheDocument()
  })
})
