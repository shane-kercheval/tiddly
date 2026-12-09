/**
 * Tests for the session-expiry UI contract (plan M3 step 7): the dialog
 * renders in place with popup OAuth pinned and a same-location redirect,
 * resumes parked requests when a session reappears, and offers no dismiss
 * path (re-auth is the only way forward; drafts protect the work).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AxiosError, type AxiosAdapter } from 'axios'
import { useState, type ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { useAuth, useClerk, useSession, useUser } from '@clerk/clerk-react'
import { AuthProvider } from './AuthProvider'
import { ProtectedRoute } from './ProtectedRoute'
import { SessionExpiryGuard } from './SessionExpiredDialog'
import { api } from '../services/api'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { setPageOwnerForTests } from '../utils/pageSession'

let mockIsDevMode = false

vi.unmock('../hooks/useAuthStatus')

vi.mock('../config', () => ({
  config: { apiUrl: 'http://localhost:8000', clerk: { publishableKey: 'unused' } },
  get isDevMode() {
    return mockIsDevMode
  },
}))

const mockSignInProps = vi.fn()
vi.mock('@clerk/clerk-react', () => ({
  ClerkProvider: ({ children }: { children: ReactNode }) => children,
  SignIn: (props: Record<string, unknown>) => {
    mockSignInProps(props)
    return <div data-testid="clerk-sign-in" />
  },
  useAuth: vi.fn(),
  useClerk: vi.fn(),
  useSession: vi.fn(),
  useUser: vi.fn(),
}))

function setExpired(): void {
  useSessionExpiryStore.setState({ expired: true, pending: [] })
}

function token(userId: string): string {
  return `test.${btoa(JSON.stringify({ sub: userId }))}.test`
}

function mockActiveAccount(initialUserId: string): (next: string | null) => void {
  let userId: string | null = initialUserId
  const getToken = async (): Promise<string | null> => userId ? token(userId) : null
  vi.mocked(useAuth).mockImplementation(() => ({
    isLoaded: true, isSignedIn: userId !== null, userId, getToken,
  }) as ReturnType<typeof useAuth>)
  vi.mocked(useUser).mockReturnValue({ user: null } as ReturnType<typeof useUser>)
  const clerk = { get user() { return userId ? { id: userId } : null } }
  vi.mocked(useClerk).mockReturnValue(clerk as ReturnType<typeof useClerk>)
  return (next) => { userId = next }
}

function DraftEditor({ save }: { save: (title: string) => void }): ReactNode {
  const [title, setTitle] = useState('')
  return (
    <>
      <input aria-label="Note title" value={title} onChange={(event) => setTitle(event.target.value)} />
      <button type="button" onClick={() => save(title)}>Save note</button>
    </>
  )
}

describe('SessionExpiryGuard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsDevMode = false
    useSessionExpiryStore.setState({ expired: false, pending: [] })
    vi.mocked(useAuth).mockReturnValue({
      isSignedIn: false,
    } as unknown as ReturnType<typeof useAuth>)
    vi.mocked(useSession).mockReturnValue({
      session: null,
    } as unknown as ReturnType<typeof useSession>)
  })

  it('renders nothing while the session is healthy', () => {
    render(<SessionExpiryGuard />)
    expect(screen.queryByTestId('clerk-sign-in')).toBeNull()
  })

  it('renders nothing in dev mode', () => {
    mockIsDevMode = true
    setExpired()
    render(<SessionExpiryGuard />)
    expect(screen.queryByTestId('clerk-sign-in')).toBeNull()
  })

  it('on expiry: shows the in-place dialog with popup OAuth and a same-location redirect', () => {
    setExpired()
    render(<SessionExpiryGuard />)

    expect(screen.getByTestId('clerk-sign-in')).toBeInTheDocument()
    expect(screen.getByText('Your session expired')).toBeInTheDocument()
    // The two props that uphold the no-navigation contract:
    expect(mockSignInProps).toHaveBeenCalledWith(
      expect.objectContaining({
        oauthFlow: 'popup',
        forceRedirectUrl: window.location.pathname + window.location.search,
      }),
    )
  })

  it('resumes parked requests on a genuine signed-out -> signed-in transition', async () => {
    // Expiry begins signed-out (a real session expiry flips isSignedIn false).
    setExpired()
    const retry = vi.fn().mockResolvedValue('replayed')
    const parked = useSessionExpiryStore.getState().parkRequest(retry, new Error('401'))

    const { rerender } = render(<SessionExpiryGuard />)
    expect(retry).not.toHaveBeenCalled()

    // User signs back in: false -> true transition triggers the replay.
    vi.mocked(useAuth).mockReturnValue({
      isSignedIn: true,
    } as unknown as ReturnType<typeof useAuth>)
    rerender(<SessionExpiryGuard />)

    await expect(parked).resolves.toBe('replayed')
    await waitFor(() =>
      expect(useSessionExpiryStore.getState().expired).toBe(false),
    )
  })

  it('does not submit a parked note save under a different account after re-auth', async () => {
    const setActiveAccount = mockActiveAccount('userA')
    const attempts: { account: string; title: string }[] = []
    const adapter: AxiosAdapter = async (config) => {
      const authorization = config.headers.get('Authorization')
      const account = authorization === `Bearer ${token('userA')}` ? 'userA'
        : authorization === `Bearer ${token('userB')}` ? 'userB' : 'unknown'
      attempts.push({ account, title: (JSON.parse(config.data) as { title: string }).title })
      const response = { data: {}, status: 200, statusText: 'OK', headers: {}, config }
      if (account === 'userA') {
        setActiveAccount(null)
        throw new AxiosError('Session expired', undefined, config, undefined, { ...response, status: 401 })
      }
      return response
    }
    const app = () => (
      <MemoryRouter><AuthProvider><SessionExpiryGuard /></AuthProvider></MemoryRouter>
    )
    const { rerender } = render(app())

    try {
      const save = api.post('/notes/', { title: 'Note from A' }, { adapter }).catch(() => {})
      await waitFor(() => expect(useSessionExpiryStore.getState().pending).toHaveLength(1))
      rerender(app())
      expect(screen.getByText('Your session expired')).toBeInTheDocument()
      expect(attempts).toEqual([{ account: 'userA', title: 'Note from A' }])

      setActiveAccount('userB')
      rerender(app())

      await save
      expect(attempts).toEqual([{ account: 'userA', title: 'Note from A' }])
    } finally {
      useSessionExpiryStore.getState().reset()
    }
  })

  it('does not expose an unsaved editor from the previous account after an external sign-in', async () => {
    const setActiveAccount = mockActiveAccount('userA')
    const submissions: { account: string; title: string }[] = []
    const adapter: AxiosAdapter = async (config) => {
      const account = config.headers.get('Authorization') === `Bearer ${token('userB')}`
        ? 'userB' : 'other'
      submissions.push({ account, title: (JSON.parse(config.data) as { title: string }).title })
      return { data: {}, status: 201, statusText: 'Created', headers: {}, config }
    }
    let save: Promise<unknown> | undefined
    const submit = (title: string): void => {
      save = api.post('/notes/', { title }, { adapter }).catch(() => {})
    }
    const app = () => (
      <MemoryRouter initialEntries={['/app/notes/new']}>
        <AuthProvider>
          <SessionExpiryGuard />
          <Routes>
            <Route element={<ProtectedRoute />}>
              <Route path="/app/notes/new" element={<DraftEditor save={submit} />} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    )
    const { rerender } = render(app())
    fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: 'Note from A' } })

    setActiveAccount(null)
    rerender(app())
    expect(screen.getByText('Your session expired')).toBeInTheDocument()
    expect(useSessionExpiryStore.getState().pending).toHaveLength(0)

    setActiveAccount('userB')
    rerender(app())

    const retainedDraft = screen.queryByDisplayValue('Note from A') !== null
    if (retainedDraft) {
      fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
      await save
    }
    expect({
      expiryDialogOpen: screen.queryByText('Your session expired') !== null,
      retainedDraft,
      submissions,
      parkedRequests: useSessionExpiryStore.getState().pending.length,
    }).toEqual({ expiryDialogOpen: false, retainedDraft: false, submissions: [], parkedRequests: 0 })
  })

  it('does not retry a late 401 under the new account before parking', async () => {
    const setActiveAccount = mockActiveAccount('userA')
    let release401!: () => void
    const lateResponse = new Promise<void>((resolve) => { release401 = resolve })
    const attempts: string[] = []
    const adapter: AxiosAdapter = async (config) => {
      const authorization = config.headers.get('Authorization')
      const account = authorization === `Bearer ${token('userA')}` ? 'userA'
        : authorization === `Bearer ${token('userB')}` ? 'userB' : 'unknown'
      attempts.push(account)
      const response = { data: {}, status: 201, statusText: 'Created', headers: {}, config }
      if (attempts.length === 1) {
        await lateResponse
        throw new AxiosError('Unauthorized', undefined, config, undefined, { ...response, status: 401 })
      }
      return response
    }
    const app = () => (
      <MemoryRouter><AuthProvider><SessionExpiryGuard /></AuthProvider></MemoryRouter>
    )
    const { rerender } = render(app())

    const save = api.post('/notes/', { title: 'Note from A' }, { adapter }).catch(() => {})
    await waitFor(() => expect(attempts).toEqual(['userA']))

    setActiveAccount(null)
    rerender(app())
    setActiveAccount('userB')
    rerender(app())
    release401()

    await save
    expect({ attempts, parkedRequests: useSessionExpiryStore.getState().pending.length }).toEqual({
      attempts: ['userA'], parkedRequests: 0,
    })
  })

  it('does NOT auto-resume in the desync case (expired while Clerk still signed-in)', async () => {
    // The backend rejects a token Clerk's client believes is valid, so we
    // enter `expired` with isSignedIn already true and never transitioning.
    // Resuming here would loop against the backend forever.
    vi.mocked(useAuth).mockReturnValue({
      isSignedIn: true,
    } as unknown as ReturnType<typeof useAuth>)
    const retry = vi.fn().mockResolvedValue('should-not-run')
    const parked = useSessionExpiryStore.getState().parkRequest(retry, new Error('401'))
    parked.catch(() => {}) // avoid unhandled-rejection noise on cleanup

    render(<SessionExpiryGuard />)

    // The dialog is up and the request stays parked — no replay, no resolve.
    expect(screen.getByTestId('clerk-sign-in')).toBeInTheDocument()
    expect(retry).not.toHaveBeenCalled()
    expect(useSessionExpiryStore.getState().expired).toBe(true)
    expect(useSessionExpiryStore.getState().pending).toHaveLength(1)
  })

  it('toggles the body-level spinner-suppression class with the expired state', async () => {
    setExpired()
    const { rerender } = render(<SessionExpiryGuard />)
    expect(document.body.classList.contains('session-expired')).toBe(true)

    // Re-auth resolves the expiry (genuine false -> true transition): class
    // comes off with the dialog.
    vi.mocked(useAuth).mockReturnValue({
      isSignedIn: true,
    } as unknown as ReturnType<typeof useAuth>)
    rerender(<SessionExpiryGuard />)
    await waitFor(() =>
      expect(useSessionExpiryStore.getState().expired).toBe(false),
    )
    await waitFor(() =>
      expect(document.body.classList.contains('session-expired')).toBe(false),
    )
  })

  describe('the account it asks for', () => {
    const rest = 'to continue. Your work is saved as a draft, and any pending save will finish automatically. '
      + 'If you sign in with a different account, this page closes and the pending save is not sent.'

    it("names the page owner's email in bold, rendered with no provider around it", () => {
      setPageOwnerForTests('userA', 'ada@example.com')
      setExpired()
      render(<SessionExpiryGuard />)

      expect(screen.getByText('Your session expired')).toBeInTheDocument()
      expect(screen.getByText('ada@example.com').tagName).toBe('STRONG')
      expect(screen.getByText(/^Sign back in as/).textContent).toBe(`Sign back in as ada@example.com ${rest}`)
    })

    it('asks for the same account when the email is not known', () => {
      setPageOwnerForTests('userA')
      setExpired()
      render(<SessionExpiryGuard />)

      expect(screen.getByText(/^Sign back in/).textContent).toBe(`Sign back in with the same account ${rest}`)
    })
  })
})
