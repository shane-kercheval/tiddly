import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ClerkInstanceContext, UserContext } from '@clerk/shared/react'
import { ClerkAPIResponseError } from '@clerk/shared/error'
import type { useUser } from '@clerk/clerk-react'
import type { ComponentProps, ReactNode } from 'react'
import {
  createMemoryRouter, Link, MemoryRouter, Route, RouterProvider, Routes, useLocation,
} from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ProtectedRoute } from '../components/ProtectedRoute'
import { useUnsavedChangesWarning } from '../hooks/useUnsavedChangesWarning'
import { queryClient } from '../queryClient'
import { api, setupAuthInterceptor } from '../services/api'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { readReadingMode, writeReadingMode } from '../utils/readingModeCache'
import { AccountDeleted } from './AccountDeleted'
import { AccountDeletionUnconfirmed, DeleteAccountPage } from './DeleteAccountPage'

type UserResource = NonNullable<ReturnType<typeof useUser>['user']>

let mockDevMode: boolean
let renderedUser: UserResource | null
const logout = vi.fn()
const replaceLocation = vi.fn()
vi.mock('../utils/replaceLocation', () => ({ replaceLocation: (url: string) => replaceLocation(url) }))

vi.mock('../config', () => ({
  get isDevMode() { return mockDevMode },
  config: { apiUrl: 'http://localhost:8000' },
}))
vi.mock('../hooks/useAuthActions', () => ({
  useAuthActions: () => ({ logout }),
}))
vi.mock('../hooks/useAuthStatus', () => ({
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
type IdentityListener = (resources: { user: UserResource | null }) => void
const identityListeners = new Set<IdentityListener>()
const clerk = {
  user: null as UserResource | null,
  __internal_openReverification: openVerification,
  signOut,
  addListener: (listener: IdentityListener): (() => void) => {
    identityListeners.add(listener)
    return () => { identityListeners.delete(listener) }
  },
}

function switchIdentity(user: UserResource | null): void {
  clerk.user = user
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
          <Route path="/account-deletion-unconfirmed" element={<AccountDeletionUnconfirmed />} />
          <Route path="/" element={<div>Home</div>} />
        </Routes>
      </MemoryRouter>
    </WithClerk>
  )
}

function DirtyEditorProbe(): ReactNode {
  const { showDialog } = useUnsavedChangesWarning(true)
  return (
    <>
      <Link to="/">Leave page</Link>
      {showDialog && <p>Navigation blocked</p>}
    </>
  )
}

function dataRouter(extra?: ReactNode): ReturnType<typeof createMemoryRouter> {
  return createMemoryRouter([
    {
      element: <ProtectedRoute />,
      children: [{ path: '/app/delete-account', element: <><DeleteAccountPage />{extra}</> }],
    },
    { path: '/account-deleted', element: <AccountDeleted /> },
    { path: '/account-deletion-unconfirmed', element: <AccountDeletionUnconfirmed /> },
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

function clerkError(code: string, message: string): ClerkAPIResponseError {
  return new ClerkAPIResponseError(message, {
    status: 403,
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
    mockDevMode = false
    accountA = fixtureUser('userA', 'alice@example.com')
    clerk.user = accountA
    renderedUser = accountA
    useSessionExpiryStore.setState(useSessionExpiryStore.getInitialState(), true)
    clearQueryCache = vi.spyOn(queryClient, 'clear')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    identityListeners.clear()
    useAIStore.getState().clearAllKeys()
    localStorage.clear()
  })

  function expectNoTeardown(): void {
    expect(useSessionExpiryStore.getState()).toMatchObject({
      accountDeleted: false, deliberateLogout: false, deletionPending: false,
    })
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
    expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')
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
    const resolve = holdDelete(accountA)
    render(memoryTree())
    expect(screen.getByRole('link', { name: 'Back to Account settings' })).toBeInTheDocument()
    confirmWith()
    expect(screen.queryByRole('link', { name: 'Back to Account settings' })).not.toBeInTheDocument()
    expect(screen.getByText('Back to Account settings')).toHaveAttribute('aria-disabled', 'true')
    await act(async () => {
      switchIdentity(null)
      resolve()
    })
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
    await screen.findByRole('heading', { name: 'Account deleted' })
  })

  it('clears local account data and replaces the deletion page on success', async () => {
    queryClient.setQueryData(['account-a'], 'cached')
    useAIStore.getState().setApiKey('suggestions', 'fixture-key')
    localStorage.setItem('tiddly:draft:note:fixture', 'draft')
    writeReadingMode('note-fixture', true)
    const states: boolean[] = []
    const unsubscribe = useSessionExpiryStore.subscribe((state) => states.push(state.accountDeleted))
    try {
      const router = dataRouter(<DirtyEditorProbe />)
      render(<WithClerk><RouterProvider router={router} /></WithClerk>)
      confirmWith()
      await screen.findByRole('heading', { name: 'Account deleted' })
      expect(router.state.location.pathname).toBe('/account-deleted')
      expect(router.state.historyAction).toBe('REPLACE')
      expect(states).toContain(true)
      expect(useSessionExpiryStore.getState()).toMatchObject({
        accountDeleted: false, deliberateLogout: true, deletionPending: false, deletingUserId: 'userA',
      })
      expect(queryClient.getQueryData(['account-a'])).toBeUndefined()
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
      expect(localStorage.getItem('tiddly:draft:note:fixture')).toBeNull()
      expect(readReadingMode('note-fixture')).toBe(false)
      expect(signOut).toHaveBeenCalledExactlyOnceWith({ redirectUrl: '/account-deleted' })
    } finally {
      unsubscribe()
    }
  })

  it('announces a Clerk API rejection and clears the hold without teardown', async () => {
    vi.mocked(accountA.delete).mockRejectedValueOnce(clerkError('delete_self_disabled', 'Account deletion is disabled.'))
    render(memoryTree())
    confirmWith()
    expect(await screen.findByRole('alert')).toHaveTextContent('Account deletion is disabled.')
    expectNoTeardown()
    expect(useSessionExpiryStore.getState().deletingUserId).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeEnabled()
  })

  it('does not call a resolved deletion successful while Clerk still holds A', async () => {
    vi.useFakeTimers()
    vi.mocked(accountA.delete).mockResolvedValueOnce(undefined)
    localStorage.setItem('tiddly:draft:note:fixture', 'draft')
    render(memoryTree())
    confirmWith()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })

    expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Reload the Delete account page' })).toHaveAttribute('href', '/app/delete-account')
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(localStorage.getItem('tiddly:draft:note:fixture')).toBe('draft')
    expect(signOut).not.toHaveBeenCalled()
    expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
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
    expect(screen.getByRole('heading', { name: 'Account deleted' })).toBeInTheDocument()
    expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
  })

  it.each([false, true])('shows unknown transport outcome without teardown or expiry (signed out: %s)', async (signedOut) => {
    let reject!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    const { rerender } = render(memoryTree())
    const expired: boolean[] = []
    const unsubscribe = useSessionExpiryStore.subscribe((state) => expired.push(state.expired))
    try {
      confirmWith()
      if (signedOut) {
        switchIdentity(null)
        rerender(memoryTree())
      }
      await act(async () => reject(new Error('Offline')))
      expect(screen.getByRole('heading', { name: 'Deletion could not be confirmed' })).toBeInTheDocument()
      expect(screen.getByText(/A sign-in prompt only means this browser is signed out/)).toBeInTheDocument()
      expect(clearQueryCache).not.toHaveBeenCalled()
      expect(signOut).not.toHaveBeenCalled()
      expect(expired).not.toContain(true)
      expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
    } finally {
      unsubscribe()
    }
  })

  it('uses a matching backend deletion response when the Clerk response is lost', async () => {
    let reject!: (error: Error) => void
    vi.mocked(accountA.delete).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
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

      expect(screen.getByRole('heading', { name: 'Account deleted' })).toBeInTheDocument()
      expect(clearQueryCache).toHaveBeenCalledOnce()
      expect(useSessionExpiryStore.getState().deletionPending).toBe(false)
    } finally {
      eject()
    }
  })

  it('opens Clerk reverification and retries even if React no longer has the user', async () => {
    const { rerender } = render(memoryTree())
    const prompt = await triggerVerification(accountA)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(useSessionExpiryStore.getState().deletionPending).toBe(true)
    renderedUser = null
    rerender(memoryTree())
    await act(async () => prompt.afterVerification())
    expect(accountA.delete).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: 'Account deleted' })).toBeInTheDocument()
  })

  it('clears the hold when Clerk reverification is canceled', async () => {
    render(memoryTree())
    const prompt = await triggerVerification(accountA)
    await act(async () => prompt.afterVerificationCancelled())
    expect(screen.getByRole('status')).toHaveTextContent('Verification was canceled. Your account was not deleted.')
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
    expectNoTeardown()
    expect(useSessionExpiryStore.getState().deletingUserId).toBeNull()
    expect(accountA.delete).toHaveBeenCalledTimes(2)
    expect(openVerification).toHaveBeenCalledOnce()
  })

  it('does not retry Clerk deletion if another account is active after reverification', async () => {
    render(memoryTree())
    const prompt = await triggerVerification(accountA)
    const accountB = fixtureUser('userB', 'bob@example.com')
    clerk.user = accountB
    await act(async () => prompt.afterVerification())
    expect(screen.getByRole('status')).toHaveTextContent('The signed-in account changed. Your account was not deleted.')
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

    switchIdentity(accountA)
    rerender(memoryTree())
    await act(async () => prompt.afterVerification())
    expect(accountA.delete).toHaveBeenCalledOnce()
    expect(clearQueryCache).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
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

  it("leaves B signed in with unsaved-change protection if A's delete succeeds after the switch", async () => {
    const resolve = holdDelete(accountA)
    const router = dataRouter(<DirtyEditorProbe />)
    const tree = (): ReactNode => <WithClerk><RouterProvider router={router} /></WithClerk>
    const { rerender } = render(tree())

    confirmWith()
    const accountB = fixtureUser('userB', 'bob@example.com')
    clerk.user = accountB
    await act(async () => resolve())
    renderedUser = accountB
    rerender(tree())

    expect(useSessionExpiryStore.getState()).toMatchObject({
      accountDeleted: false, deliberateLogout: false, deletionPending: false, deletingUserId: 'userA',
    })
    expect(screen.getByRole('status')).toHaveTextContent('Your previous account was deleted. You are now signed in as bob@example.com.')
    expect(confirmationInput()).toHaveValue('')
    expect(signOut).not.toHaveBeenCalled()
    expect(clearQueryCache).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('link', { name: 'Leave page' }))
    expect(screen.getByText('Navigation blocked')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/app/delete-account')
  })

  it('keeps the route mounted through sign-out and never marks expiry before or after resolution', async () => {
    const resolve = holdDelete(accountA)
    const { rerender } = render(memoryTree())
    const expired: boolean[] = []
    const unsubscribe = useSessionExpiryStore.subscribe((state) => expired.push(state.expired))
    try {
      confirmWith()
      clerk.user = null
      renderedUser = null
      rerender(memoryTree())
      expect(useSessionExpiryStore.getState().expired).toBe(false)
      expect(screen.getByTestId('path')).toHaveTextContent('/app/delete-account')

      await act(async () => resolve())
      expect(screen.getByTestId('path')).toHaveTextContent('/account-deleted')
      expect(useSessionExpiryStore.getState()).toMatchObject({
        deletionPending: false, accountDeleted: false, deletingUserId: 'userA',
      })
      expect(expired).not.toContain(true)
    } finally {
      unsubscribe()
    }
  })

  it('finishes the hold when local cleanup throws and sign-out rejects', async () => {
    clearQueryCache.mockImplementationOnce(() => { throw new Error('Storage blocked') })
    signOut.mockRejectedValueOnce(new Error('Session already ended'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(memoryTree())
    confirmWith()
    await screen.findByRole('heading', { name: 'Account deleted' })
    expect(useSessionExpiryStore.getState()).toMatchObject({ deletionPending: false, expired: false })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('clear-queries'), 'Error')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('sign-out'), 'Error')
  })

  it.each(['throws', 'rejects', 'is superseded'])('loads confirmation directly when signed-out navigation %s', async (mode) => {
    vi.useFakeTimers()
    const resolve = holdDelete(accountA)
    const router = dataRouter()
    const navigate = router.navigate
    vi.spyOn(router, 'navigate').mockImplementationOnce((to, options) => {
      if (mode === 'throws') throw new Error('Navigation failed')
      if (mode === 'rejects') return Promise.reject(new Error('Navigation failed'))
      if (typeof to === 'number') throw new Error('Expected a path')
      const confirmation = navigate(to, options)
      return Promise.all([confirmation, navigate('/')]).then(() => {})
    })
    const tree = (): ReactNode => <WithClerk><RouterProvider router={router} /></WithClerk>
    const { rerender } = render(tree())
    confirmWith()
    switchIdentity(null)
    rerender(tree())

    await act(async () => {
      resolve()
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
    expect(useSessionExpiryStore.getState()).toMatchObject({
      deletionPending: false, accountDeleted: false, deletingUserId: 'userA', expired: false,
    })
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
