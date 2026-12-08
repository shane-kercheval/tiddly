import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ClerkInstanceContext, UserContext } from '@clerk/shared/react'
import { ClerkAPIResponseError } from '@clerk/shared/error'
import type { UserResource } from '@clerk/shared/types'
import type { ComponentProps, ReactNode } from 'react'
import {
  createMemoryRouter, Link, MemoryRouter, Route, RouterProvider, Routes, useLocation,
} from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ProtectedRoute } from '../components/ProtectedRoute'
import { useUnsavedChangesWarning } from '../hooks/useUnsavedChangesWarning'
import { queryClient } from '../queryClient'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { readReadingMode, writeReadingMode } from '../utils/readingModeCache'
import { AccountDeleted } from './AccountDeleted'
import { DeleteAccountPage } from './DeleteAccountPage'

let mockDevMode: boolean
let renderedUser: UserResource | null
const logout = vi.fn()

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
    delete: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    ...options,
  } as UserResource
}

interface ReverificationPrompt {
  afterVerification: () => void
  afterVerificationCancelled: () => void
}

const openVerification = vi.fn<(prompt: ReverificationPrompt) => void>()
const signOut = vi.fn().mockResolvedValue(undefined)
const clerk = { user: null as UserResource | null, __internal_openReverification: openVerification, signOut }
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
  return () => resolveDelete()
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

  it.each([
    { error: clerkError('delete_self_disabled', 'Account deletion is disabled.'), text: 'Account deletion is disabled.' },
    { error: new Error('Offline'), text: 'Could not delete your account right now. Please try again.' },
  ])('clears the hold and announces a deletion failure ($text)', async ({ error, text }) => {
    vi.mocked(accountA.delete).mockRejectedValueOnce(error)
    render(memoryTree())
    confirmWith()
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expectNoTeardown()
    expect(useSessionExpiryStore.getState().deletingUserId).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeEnabled()
  })

  it('opens the real Clerk reverification wrapper and retries the captured user', async () => {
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

  it.each([
    { label: 'throws', navigate: () => { throw new Error('Navigation failed') } },
    { label: 'rejects', navigate: () => Promise.reject(new Error('Navigation failed')) },
  ])('releases the hold if terminal navigation $label', async ({ navigate }) => {
    const router = dataRouter()
    vi.spyOn(router, 'navigate').mockImplementationOnce(navigate)
    render(<WithClerk><RouterProvider router={router} /></WithClerk>)
    confirmWith()
    expect(await screen.findByRole('alert')).toHaveTextContent(/your account was deleted.*could not open the confirmation page/i)
    expect(useSessionExpiryStore.getState()).toMatchObject({
      deletionPending: false, accountDeleted: false, deliberateLogout: false, deletingUserId: 'userA',
    })
    expect(signOut).not.toHaveBeenCalled()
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
