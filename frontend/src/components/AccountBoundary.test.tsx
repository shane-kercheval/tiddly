/**
 * The page-owner boundary in AuthProvider, with the real request gate: one
 * loaded page serves the first account that signs in on it, and another account,
 * a sign-out, or the browser setting the page aside closes it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { StrictMode, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import toast, { Toaster } from 'react-hot-toast'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AuthProvider } from './AuthProvider'
import { ProtectedRoute } from './ProtectedRoute'
import { SessionExpiryGuard } from './SessionExpiredDialog'
import { Modal } from './ui/Modal'
import { useAuthActions } from '../hooks/useAuthActions'
import { useAuthStatus } from '../hooks/useAuthStatus'
import { useDraftAutosave } from '../hooks/useDraftAutosave'
import { useOwnedLocationState, withPageOwner } from '../hooks/useOwnedLocationState'
import { BASE_TITLE, usePageTitle } from '../hooks/usePageTitle'
import { queryClient } from '../queryClient'
import { api, RequestRefusedError } from '../services/api'
import { defaultConfigs, useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { aiConfigRows, storedAIConfig } from '../test/aiConfigStorage'
import { draftKey } from '../utils/drafts'
import { DEV_USER_ID, getPageSnapshot, recordPageOwner } from '../utils/pageSession'
import { replaceLocation } from '../utils/replaceLocation'

vi.unmock('../hooks/useAuthStatus')
vi.unmock('../hooks/useAuthActions')

let mockIsDevMode = false
vi.mock('../config', () => ({
  config: { apiUrl: 'http://localhost:8000', clerk: { publishableKey: 'pk_test_fixture' } },
  get isDevMode() {
    return mockIsDevMode
  },
}))

vi.mock('../utils/replaceLocation', () => ({ replaceLocation: vi.fn(), reloadPage: vi.fn() }))

const clerk = vi.hoisted(() => {
  const state = {
    isLoaded: true,
    userId: 'userA' as string | null,
    /** Clerk reports a session with a pending sign-up task as signed out. */
    pendingSignUp: false,
    email: 'ada@example.com' as string | null,
    hasPrimaryEmail: true,
    refresh: null as Promise<string | null> | null,
  }
  const token = (userId: string): string => `test.${btoa(JSON.stringify({ sub: userId }))}.test`
  // One identity for the life of the file, as Clerk's useCallback gives it.
  const getToken = vi.fn(async (options?: { skipCache?: boolean }): Promise<string | null> => {
    if (options?.skipCache && state.refresh) return state.refresh
    return state.isLoaded && !state.pendingSignUp && state.userId ? token(state.userId) : null
  })
  const signOut = vi.fn(async (): Promise<void> => {})
  const instance = {
    get user() { return state.userId ? { id: state.userId } : null },
    signOut,
    openSignIn: vi.fn(),
    openSignUp: vi.fn(),
    addListener: () => () => {},
    status: 'ready',
  }
  const router = {
    push: null as ((to: string) => void) | null,
    replace: null as ((to: string) => void) | null,
  }
  return { state, token, getToken, signOut, instance, router }
})

vi.mock('@clerk/clerk-react', () => ({
  ClerkProvider: (props: { children: ReactNode; routerPush: (to: string) => void; routerReplace: (to: string) => void }) => {
    clerk.router.push = props.routerPush
    clerk.router.replace = props.routerReplace
    return props.children
  },
  SignIn: () => <div data-testid="clerk-sign-in" />,
  useAuth: () => {
    const { isLoaded, userId, pendingSignUp } = clerk.state
    return {
      isLoaded,
      isSignedIn: isLoaded ? userId !== null && !pendingSignUp : undefined,
      userId: isLoaded && !pendingSignUp ? userId : isLoaded ? null : undefined,
      sessionId: isLoaded && userId ? `session-${userId}` : null,
      getToken: clerk.getToken,
    }
  },
  useClerk: () => clerk.instance,
  useSession: () => ({ session: null }),
  // Clerk's useUser returns the user of a session with a pending task, which useAuth reports as signed out.
  useUser: () => ({
    user: clerk.state.userId && clerk.state.isLoaded
      ? {
        id: clerk.state.userId,
        primaryEmailAddress: clerk.state.email && clerk.state.hasPrimaryEmail
          ? { emailAddress: clerk.state.email }
          : null,
        emailAddresses: clerk.state.email ? [{ emailAddress: clerk.state.email }] : [],
      }
      : null,
  }),
}))

function respond(config: InternalAxiosRequestConfig, status = 200): AxiosResponse {
  return { data: {}, status, statusText: String(status), headers: {}, config }
}

function accountOf(config: InternalAxiosRequestConfig): string {
  const authorization = config.headers.get('Authorization')
  for (const userId of ['userA', 'userB', 'userC']) {
    if (authorization === `Bearer ${clerk.token(userId)}`) return userId
  }
  return 'none'
}

/** Records each request's account; answers 401 to the requests the test chooses. */
function recordingAdapter(unauthorized: (attempt: number) => boolean = () => false): {
  adapter: AxiosAdapter
  attempts: { account: string; body: unknown }[]
} {
  const attempts: { account: string; body: unknown }[] = []
  const adapter: AxiosAdapter = async (config) => {
    attempts.push({ account: accountOf(config), body: config.data ? JSON.parse(config.data as string) : null })
    if (unauthorized(attempts.length)) {
      throw new AxiosError('Unauthorized', undefined, config, undefined, respond(config, 401))
    }
    return respond(config)
  }
  return { adapter, attempts }
}

function signInAs(userId: string | null): void {
  clerk.state.isLoaded = true
  clerk.state.pendingSignUp = false
  clerk.state.userId = userId
}

function DraftEditor({ onSave, onKey }: { onSave?: (title: string) => void; onKey?: (key: string | null) => void }): ReactNode {
  const [title, setTitle] = useState('')
  const storageKey = draftKey('note', 'new')
  onKey?.(storageKey)
  useDraftAutosave({ storageKey, current: { title }, isDirty: title !== '' })
  return (
    <>
      <input aria-label="Note title" value={title} onChange={(event) => setTitle(event.target.value)} />
      <button type="button" onClick={() => onSave?.(title)}>Save note</button>
    </>
  )
}

function LogoutButton(): ReactNode {
  const { logout } = useAuthActions()
  return <button type="button" onClick={logout}>Log out</button>
}

function LocationProbe(): ReactNode {
  return <span data-testid="location">{useLocation().pathname}</span>
}

function storedDraftTitle(): string | null {
  const raw = localStorage.getItem('tiddly:u:userA:draft:note:new')
  return raw ? (JSON.parse(raw) as { data: { title: string } }).data.title : null
}

function appTree(children: ReactNode, initialPath = '/app/notes/new'): ReactNode {
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <LocationProbe />
      <AuthProvider>
        <SessionExpiryGuard />
        {children}
      </AuthProvider>
    </MemoryRouter>
  )
}

function editorRoutes(editor: ReactNode = <DraftEditor />): ReactNode {
  return (
    <Routes>
      <Route element={<ProtectedRoute />}>
        <Route path="/app/notes/new" element={editor} />
        <Route path="/app/content" element={<div>Content list</div>} />
      </Route>
    </Routes>
  )
}

describe('account boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsDevMode = false
    signInAs('userA')
    clerk.state.email = 'ada@example.com'
    clerk.state.hasPrimaryEmail = true
    clerk.state.refresh = null
    clerk.signOut.mockImplementation(async () => {})
    useSessionExpiryStore.setState(useSessionExpiryStore.getInitialState(), true)
    // Hydration keeps what is in memory when storage has nothing; on a page with no owner this writes nothing.
    useAIStore.setState({ useCaseConfigs: defaultConfigs() })
    localStorage.clear()
    queryClient.clear()
  })

  afterEach(() => {
    useSessionExpiryStore.getState().reset()
  })

  describe('the same account and a different account', () => {
    it('keeps the editor and sends the parked save once as A when A signs back in', async () => {
      const { adapter, attempts } = recordingAdapter((attempt) => {
        if (attempt === 1) signInAs(null)
        return attempt === 1
      })
      let save: Promise<unknown> | undefined
      const tree = (): ReactNode => appTree(editorRoutes(
        <DraftEditor onSave={(title) => { save = api.post('/notes/', { title }, { adapter }) }} />,
      ))
      const { rerender } = render(tree())
      fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: 'Note from A' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
      await waitFor(() => expect(useSessionExpiryStore.getState().pending).toHaveLength(1))
      rerender(tree())
      expect(screen.getByText('Your session expired')).toBeInTheDocument()

      signInAs('userA')
      rerender(tree())
      await save

      expect(screen.getByRole('textbox', { name: 'Note title' })).toHaveValue('Note from A')
      expect(attempts).toEqual([
        { account: 'userA', body: { title: 'Note from A' } },
        { account: 'userA', body: { title: 'Note from A' } },
      ])
      expect(getPageSnapshot()).toMatchObject({ ownerId: 'userA', closedReason: null })
    })

    it('shows the neutral screen in the render that first has B, and sends nothing as B', async () => {
      const clerkIdsSeen: (string | null)[] = []
      let sendLater: (() => Promise<unknown>) | undefined
      const { adapter, attempts } = recordingAdapter()
      function Recorder(): ReactNode {
        clerkIdsSeen.push(clerk.state.userId)
        useLayoutEffect(() => {
          sendLater = () => api.post('/notes/', { title: 'Late save from A' }, { adapter })
        })
        return <div>Workspace</div>
      }
      const tree = (): ReactNode => appTree(<Recorder />)
      const { rerender } = render(tree())
      expect(screen.getByText('Workspace')).toBeInTheDocument()

      signInAs('userB')
      rerender(tree())

      expect(screen.getByText('Switching accounts...')).toBeInTheDocument()
      expect(screen.queryByText('Workspace')).toBeNull()
      expect(clerkIdsSeen).not.toContain('userB')
      await expect(sendLater?.()).rejects.toBeInstanceOf(RequestRefusedError)
      expect(attempts).toEqual([])
    })

    it('stays closed when Clerk then reports signed out, or A again', () => {
      const tree = (): ReactNode => appTree(<div>Workspace</div>)
      const { rerender } = render(tree())
      signInAs('userB')
      rerender(tree())

      signInAs(null)
      rerender(tree())
      signInAs('userA')
      rerender(tree())

      expect(screen.getByText('Switching accounts...')).toBeInTheDocument()
      expect(screen.queryByText('Workspace')).toBeNull()
      expect(getPageSnapshot()).toMatchObject({ ownerId: 'userA', closedReason: 'account-changed' })
    })

    it("stays open through a pending sign-up and closes when the new account's ID arrives", () => {
      const tree = (): ReactNode => appTree(editorRoutes())
      const { rerender } = render(tree())
      signInAs(null)
      rerender(tree())
      expect(screen.getByText('Your session expired')).toBeInTheDocument()

      clerk.state.userId = 'userC'
      clerk.state.pendingSignUp = true
      rerender(tree())
      expect(getPageSnapshot().closedReason).toBeNull()
      expect(screen.getByText('Your session expired')).toBeInTheDocument()

      signInAs('userC')
      rerender(tree())
      expect(getPageSnapshot()).toMatchObject({ ownerId: 'userA', closedReason: 'account-changed' })
      expect(screen.getByText('Switching accounts...')).toBeInTheDocument()
      expect(screen.queryByText('Your session expired')).toBeNull()
    })

    it('keeps its owner and stays open when Clerk returns to loading', () => {
      const tree = (): ReactNode => appTree(<div>Workspace</div>)
      const { rerender } = render(tree())

      clerk.state.isLoaded = false
      rerender(tree())

      expect(getPageSnapshot()).toMatchObject({ ownerId: 'userA', closedReason: null })
    })
  })

  describe("the owner's email in the session-expired dialog", () => {
    it("names A's email, read while A was signed in, after A's session ends", () => {
      const tree = (): ReactNode => appTree(editorRoutes())
      const { rerender } = render(tree())
      signInAs(null)
      rerender(tree())

      expect(screen.getByText('ada@example.com').tagName).toBe('STRONG')
    })

    it('uses the first email address when the account has no primary one', () => {
      clerk.state.hasPrimaryEmail = false
      const tree = (): ReactNode => appTree(editorRoutes())
      const { rerender } = render(tree())
      signInAs(null)
      rerender(tree())

      expect(screen.getByText('ada@example.com').tagName).toBe('STRONG')
    })

    it("never records another account's email on A's page", () => {
      const tree = (): ReactNode => appTree(editorRoutes())
      const { rerender } = render(tree())
      clerk.state.email = 'bob@example.com'
      signInAs('userB')
      rerender(tree())

      expect(getPageSnapshot()).toMatchObject({ ownerId: 'userA', ownerEmail: 'ada@example.com' })
    })
  })

  describe('the first sign-in on a page', () => {
    it('reports loading with no user until the account is the recorded owner, and never shows an empty screen', () => {
      const statuses: { userId: string | null; isLoading: boolean; owner: string | null }[] = []
      const screens: string[] = []
      function StatusProbe(): ReactNode {
        const status = useAuthStatus()
        statuses.push({ userId: status.userId, isLoading: status.isLoading, owner: getPageSnapshot().ownerId })
        return null
      }
      function CommitProbe(): ReactNode {
        useLayoutEffect(() => { screens.push(document.body.textContent ?? '') })
        return null
      }
      render(appTree(
        <>
          <StatusProbe />
          <Routes>
            <Route element={<ProtectedRoute />}>
              <Route path="/app/content" element={<div>Workspace of A</div>} />
            </Route>
          </Routes>
          <CommitProbe />
        </>,
        '/app/content',
      ))

      expect(statuses[0]).toEqual({ userId: null, isLoading: true, owner: null })
      expect(statuses.at(-1)).toEqual({ userId: 'userA', isLoading: false, owner: 'userA' })
      expect(statuses.filter((status) => status.userId === 'userA' && status.owner === null)).toEqual([])
      expect(screens[0]).toContain('Authenticating...')
      expect(screens.every((text) => text.replace('/app/content', '').trim() !== '')).toBe(true)
      expect(screen.getByText('Workspace of A')).toBeInTheDocument()
    })

    it("attaches A's token to a request sent from the first passive effect that sees A", async () => {
      const { adapter, attempts } = recordingAdapter()
      let request: Promise<unknown> | undefined
      function FirstRequest(): ReactNode {
        const { userId } = useAuthStatus()
        const sent = useRef(false)
        useEffect(() => {
          if (userId === 'userA' && !sent.current) {
            sent.current = true
            request = api.get('/notes/', { adapter })
          }
        }, [userId])
        return null
      }
      render(appTree(<FirstRequest />))

      await expect(request).resolves.toMatchObject({ status: 200 })
      expect(attempts).toEqual([{ account: 'userA', body: null }])
    })
  })

  describe('account storage with the real AuthProvider', () => {
    const STORED_AI = storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } }))
    const UNOWNED_DRAFT = JSON.stringify({ data: { title: 'Unowned' }, savedAt: 100 })

    function AIKeyProbe({ seen }: { seen: (string | null)[] }): ReactNode {
      const apiKey = useAIStore((state) => state.useCaseConfigs.suggestions.apiKey)
      seen.push(apiKey)
      return <span>{`AI key: ${apiKey ?? 'none'}`}</span>
    }

    function protectedProbe(seen: (string | null)[]): ReactNode {
      return (
        <Routes>
          <Route element={<ProtectedRoute />}>
            <Route path="/app/content" element={<AIKeyProbe seen={seen} />} />
          </Route>
        </Routes>
      )
    }

    function snapshot(): Record<string, string | null> {
      return Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))
    }

    it.each([
      { mode: 'without StrictMode', strict: false },
      { mode: 'under StrictMode, which runs the layout effect, cleans it up, and runs it again', strict: true },
    ])("has A's stored AI key at A's first protected render and leaves the stored value as it was, $mode", ({ strict }) => {
      localStorage.setItem('tiddly:u:userA:ai-config', STORED_AI)
      const seen: (string | null)[] = []
      const tree = appTree(protectedProbe(seen), '/app/content')

      render(strict ? <StrictMode>{tree}</StrictMode> : tree)

      expect(screen.getByText('AI key: fake-key-1')).toBeInTheDocument()
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((apiKey) => apiKey === 'fake-key-1')).toBe(true)
      expect(localStorage.getItem('tiddly:u:userA:ai-config')).toBe(STORED_AI)
    })

    it('gives the unowned entries to the first account that signs in, with the moved key in the store at its first protected render', () => {
      localStorage.setItem('tiddly:draft:note:new', UNOWNED_DRAFT)
      localStorage.setItem('ai-config', STORED_AI)
      const seen: (string | null)[] = []

      render(appTree(protectedProbe(seen), '/app/content'))

      expect(snapshot()).toEqual({
        'tiddly:unowned-storage-claimed': 'userA',
        'tiddly:u:userA:draft:note:new': UNOWNED_DRAFT,
        'tiddly:u:userA:ai-config': STORED_AI,
      })
      expect(screen.getByText('AI key: fake-key-1')).toBeInTheDocument()
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((apiKey) => apiKey === 'fake-key-1')).toBe(true)
    })

    it('claims nothing and loads no key while no one is signed in', () => {
      signInAs(null)
      localStorage.setItem('tiddly:draft:note:new', UNOWNED_DRAFT)
      localStorage.setItem('ai-config', STORED_AI)
      localStorage.setItem('tiddly:u:userA:ai-config', STORED_AI)
      const before = snapshot()
      const seen: (string | null)[] = []

      render(appTree(<AIKeyProbe seen={seen} />, '/app/content'))

      expect(snapshot()).toEqual(before)
      expect(getPageSnapshot().ownerId).toBeNull()
      expect(screen.getByText('AI key: none')).toBeInTheDocument()
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((apiKey) => apiKey === null)).toBe(true)
    })
  })

  describe('AuthProvider mounting again in the same document', () => {
    it('keeps A as the owner, and shows only the neutral screen if B is active at the second mount', () => {
      const renders: string[] = []
      function Child(): ReactNode {
        renders.push(String(clerk.state.userId))
        return <div>Workspace</div>
      }
      const first = render(appTree(<Child />))
      first.unmount()

      const second = render(appTree(<Child />))
      expect(getPageSnapshot().ownerId).toBe('userA')
      expect(screen.getByText('Workspace')).toBeInTheDocument()
      second.unmount()

      renders.length = 0
      signInAs('userB')
      render(appTree(<Child />))
      expect(screen.getByText('Switching accounts...')).toBeInTheDocument()
      expect(renders).toEqual([])
      expect(getPageSnapshot()).toMatchObject({ ownerId: 'userA', closedReason: 'account-changed' })
    })
  })

  describe('the request gate with the real AuthProvider', () => {
    function deferredToken(): { promise: Promise<string | null>; resolve: (token: string | null) => void } {
      let resolve!: (token: string | null) => void
      const promise = new Promise<string | null>((res) => { resolve = res })
      return { promise, resolve }
    }

    it('sends nothing when AuthProvider unmounts during the 401 refresh', async () => {
      const refresh = deferredToken()
      clerk.state.refresh = refresh.promise
      const { adapter, attempts } = recordingAdapter((attempt) => attempt === 1)
      const { unmount } = render(appTree(<div>Workspace</div>))
      const request = api.post('/notes/', { title: 'Note from A' }, { adapter })
      await waitFor(() => expect(clerk.getToken).toHaveBeenCalledWith({ skipCache: true }))

      unmount()
      refresh.resolve(clerk.token('userA'))

      await expect(request).rejects.toMatchObject({ response: { status: 401 } })
      expect(attempts).toHaveLength(1)
      expect(useSessionExpiryStore.getState().pending).toHaveLength(0)
    })

    it.each([
      { refreshed: 'userA', active: 'userA' },
      { refreshed: 'userB', active: 'userA' },
      { refreshed: 'userA', active: 'userB' },
    ])(
      'sends and parks nothing when AuthProvider mounts again during the 401 refresh (refresh $refreshed, active $active)',
      async ({ refreshed, active }) => {
        const refresh = deferredToken()
        clerk.state.refresh = refresh.promise
        const { adapter, attempts } = recordingAdapter((attempt) => attempt === 1)
        const { unmount } = render(appTree(<div>Workspace</div>))
        const request = api.post('/notes/', { title: 'Note from A' }, { adapter })
        await waitFor(() => expect(clerk.getToken).toHaveBeenCalledWith({ skipCache: true }))

        unmount()
        signInAs(active)
        render(appTree(<div>Workspace</div>))
        refresh.resolve(clerk.token(refreshed))

        await expect(request).rejects.toMatchObject({ response: { status: 401 } })
        expect(attempts).toHaveLength(1)
        expect(useSessionExpiryStore.getState().pending).toHaveLength(0)
      },
    )
  })

  describe('navigation state with the real AuthProvider', () => {
    function ReturnToProbe(): ReactNode {
      const state = useOwnedLocationState<{ returnTo?: string }>()
      return <span data-testid="return-to">{state?.returnTo ?? 'none'}</span>
    }

    function OpenNoteButton(): ReactNode {
      const navigate = useNavigate()
      const open = (): void => {
        navigate('/app/notes/1', { state: withPageOwner({ returnTo: '/app/content' }) })
      }
      return <button type="button" onClick={open}>Open note</button>
    }

    function noteRoutes(): ReactNode {
      return (
        <Routes>
          <Route element={<ProtectedRoute />}>
            <Route path="/app/content" element={<OpenNoteButton />} />
            <Route path="/app/notes/1" element={<ReturnToProbe />} />
          </Route>
        </Routes>
      )
    }

    it('is readable for the owner, and stays readable while the owner is signed out behind the dialog', () => {
      const tree = (): ReactNode => appTree(noteRoutes(), '/app/content')
      const { rerender } = render(tree())
      fireEvent.click(screen.getByRole('button', { name: 'Open note' }))
      expect(screen.getByTestId('return-to')).toHaveTextContent('/app/content')

      signInAs(null)
      rerender(tree())

      expect(screen.getByText('Your session expired')).toBeInTheDocument()
      expect(screen.getByTestId('return-to')).toHaveTextContent('/app/content')
    })

    it('is not readable on a page another account owns', () => {
      signInAs('userB')
      render(
        <MemoryRouter
          initialEntries={[{ pathname: '/app/notes/1', state: { returnTo: '/app/content', pageOwner: 'userA' } }]}
        >
          <AuthProvider>{noteRoutes()}</AuthProvider>
        </MemoryRouter>,
      )

      expect(getPageSnapshot()).toMatchObject({ ownerId: 'userB', closedReason: null })
      expect(screen.getByTestId('return-to')).toHaveTextContent('none')
    })
  })

  describe('closing the page', () => {
    function UnloadFixture({ log }: { log: string[] }): ReactNode {
      useEffect(() => {
        const listener = (): void => {}
        window.addEventListener('beforeunload', listener)
        return () => {
          window.removeEventListener('beforeunload', listener)
          log.push('beforeunload removed')
        }
      }, [log])
      return <div>Workspace</div>
    }

    it('after an account change, rejects parked requests and loads /app/content once, after the page unmounts', async () => {
      window.history.replaceState({ usr: { note: { title: "A's note" } }, key: 'k', idx: 1 }, '')
      const state = window.history.state as unknown
      const log: string[] = []
      vi.mocked(replaceLocation).mockImplementation((path) => { log.push(`replace ${path}`) })
      const tree = (): ReactNode => appTree(<UnloadFixture log={log} />)
      const { rerender } = render(tree())
      const error = new Error('401 from A')
      const held = useSessionExpiryStore.getState().parkRequest(vi.fn(), error)

      signInAs('userB')
      rerender(tree())

      await expect(held).rejects.toBe(error)
      expect(log).toEqual(['beforeunload removed', 'replace /app/content'])
      expect(window.history.state).toEqual(state)
      expect(screen.getByRole('link', { name: 'Continue to Tiddly' })).toHaveAttribute('href', '/app/content')
    })

    it('replaces an open modal and toast, resets the title, and empties the query cache before it leaves', async () => {
      vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
        matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
      })))
      const atExit: { title: string; queries: number }[] = []
      vi.mocked(replaceLocation).mockImplementation(() => {
        atExit.push({ title: document.title, queries: queryClient.getQueryCache().getAll().length })
      })
      function Workspace(): ReactNode {
        usePageTitle("A's secret note")
        return (
          <Modal isOpen onClose={() => {}} title="Edit A's filter">
            <p>Filter of A</p>
          </Modal>
        )
      }
      const tree = (): ReactNode => appTree(<><Toaster /><Workspace /></>)
      const { rerender } = render(tree())
      act(() => { toast('Saved A’s note') })
      queryClient.setQueryData(['notes', 'userA'], [{ title: "A's note" }])
      expect(await screen.findByText('Saved A’s note')).toBeInTheDocument()
      expect(screen.getByText('Filter of A')).toBeInTheDocument()

      signInAs('userB')
      rerender(tree())

      expect(screen.queryByText('Filter of A')).toBeNull()
      expect(screen.queryByText('Saved A’s note')).toBeNull()
      expect(document.title).toBe(BASE_TITLE)
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
      expect(atExit).toEqual([{ title: BASE_TITLE, queries: 0 }])
      vi.unstubAllGlobals()
    })

    it('refuses requests as soon as logout() is called and signs out with the origin as the redirect', async () => {
      let afterLogout: Promise<unknown> | undefined
      const { adapter, attempts } = recordingAdapter()
      function LogoutAndSend(): ReactNode {
        const { logout } = useAuthActions()
        return (
          <button type="button" onClick={() => { logout(); afterLogout = api.get('/notes/', { adapter }) }}>
            Log out and send
          </button>
        )
      }
      render(appTree(<LogoutAndSend />))

      fireEvent.click(screen.getByRole('button', { name: 'Log out and send' }))

      await expect(afterLogout).rejects.toBeInstanceOf(RequestRefusedError)
      expect(attempts).toEqual([])
      expect(clerk.signOut).toHaveBeenCalledExactlyOnceWith({ redirectUrl: window.location.origin })
      expect(useSessionExpiryStore.getState().deliberateLogout).toBe(true)
      expect(sessionStorage.length).toBe(0)
      expect(screen.getByText('Signing out...')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/')
    })

    it.each([
      { label: 'resolves after React commits', settle: 'later', outcome: 'resolve' },
      { label: 'rejects after React commits', settle: 'later', outcome: 'reject' },
      { label: 'resolves before React commits', settle: 'at once', outcome: 'resolve' },
    ])('loads / after sign-out $label, and only after the page unmounts', async ({ settle, outcome }) => {
      const log: string[] = []
      let finish!: () => void
      clerk.signOut.mockImplementation(() => {
        log.push('signOut called')
        if (settle === 'at once') return outcome === 'resolve' ? Promise.resolve() : Promise.reject(new Error('network'))
        return new Promise<void>((resolve, reject) => {
          finish = () => {
            log.push('signOut settled')
            if (outcome === 'resolve') resolve()
            else reject(new Error('network'))
          }
        })
      })
      vi.mocked(replaceLocation).mockImplementation((path) => { log.push(`replace ${path}`) })
      render(appTree(<><UnloadFixture log={log} /><LogoutButton /></>))

      fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
      if (settle === 'later') {
        await act(async () => { await Promise.resolve() })
        expect(log).not.toContain('replace /')
        act(() => finish())
      }

      await waitFor(() => expect(log.at(-1)).toBe('replace /'))
      expect(log.indexOf('beforeunload removed')).toBeLessThan(log.indexOf('replace /'))
      expect(log.filter((entry) => entry === 'replace /')).toHaveLength(1)
    })

    it('ignores logout() and Clerk navigation on a closed page', () => {
      let logoutFromA: (() => void) | undefined
      function Capture(): ReactNode {
        const { logout } = useAuthActions()
        useLayoutEffect(() => { logoutFromA = logout })
        return <div>Workspace</div>
      }
      const tree = (): ReactNode => appTree(<Capture />, '/app/content')
      const { rerender } = render(tree())
      signInAs('userB')
      rerender(tree())

      act(() => logoutFromA?.())
      act(() => clerk.router.push?.('/app/settings/general'))
      act(() => clerk.router.replace?.('/app/settings/tokens'))

      expect(clerk.signOut).not.toHaveBeenCalled()
      expect(getPageSnapshot().closedReason).toBe('account-changed')
      expect(screen.getByTestId('location')).toHaveTextContent('/app/content')
    })

    it('ignores Clerk navigation from an app page on a closed page', () => {
      const originalUrl = window.location.pathname + window.location.search + window.location.hash
      try {
        // The test above runs at jsdom's default URL, `/`, where routerPush takes its landing-page branch.
        window.history.replaceState(null, '', '/app/content')
        const tree = (): ReactNode => appTree(<div>Workspace</div>, '/app/content')
        const { rerender } = render(tree())
        signInAs('userB')
        rerender(tree())

        act(() => clerk.router.push?.('/app/settings/general'))

        expect(getPageSnapshot().closedReason).toBe('account-changed')
        expect(screen.getByTestId('location')).toHaveTextContent('/app/content')
      } finally {
        window.history.replaceState(null, '', originalUrl)
      }
    })
  })

  describe('drafts when the page closes', () => {
    function typeTitle(title: string): void {
      fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: title } })
    }

    it('writes the latest text when logout() is called, without waiting for the autosave interval', () => {
      render(appTree(<>{editorRoutes()}<LogoutButton /></>))
      typeTitle('Typed just before logout')

      fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

      expect(storedDraftTitle()).toBe('Typed just before logout')
    })

    it('writes the latest text when the browser sets the page aside', () => {
      render(appTree(editorRoutes()))
      typeTitle('Typed just before leaving')

      const event = new Event('pagehide')
      Object.defineProperty(event, 'persisted', { value: true })
      act(() => { window.dispatchEvent(event) })

      expect(storedDraftTitle()).toBe('Typed just before leaving')
    })

    it("writes the latest text when another account's ID first renders", () => {
      const tree = (): ReactNode => appTree(editorRoutes())
      const { rerender } = render(tree())
      typeTitle('Typed just before B signed in')

      signInAs('userB')
      rerender(tree())

      expect(storedDraftTitle()).toBe('Typed just before B signed in')
    })
  })

  describe('drafts while the owner is signed out', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it("keeps the editor and A's draft key through A, signed out, and A, and autosaves while A is signed out behind the dialog", () => {
      vi.useFakeTimers()
      const keys: (string | null)[] = []
      const tree = (): ReactNode => appTree(editorRoutes(<DraftEditor onKey={(key) => keys.push(key)} />))
      const { rerender } = render(tree())
      const input = screen.getByRole('textbox', { name: 'Note title' })

      signInAs(null)
      rerender(tree())
      expect(screen.getByText('Your session expired')).toBeInTheDocument()
      fireEvent.change(input, { target: { value: 'Typed while signed out' } })
      act(() => { vi.advanceTimersByTime(2100) })
      expect(storedDraftTitle()).toBe('Typed while signed out')

      signInAs('userA')
      rerender(tree())
      fireEvent.change(input, { target: { value: 'Typed after signing back in' } })
      act(() => { vi.advanceTimersByTime(2100) })

      expect(screen.getByRole('textbox', { name: 'Note title' })).toBe(input)
      expect(storedDraftTitle()).toBe('Typed after signing back in')
      expect(new Set(keys)).toEqual(new Set(['tiddly:u:userA:draft:note:new']))
    })
  })

  describe('dev mode', () => {
    beforeEach(() => {
      mockIsDevMode = true
    })

    it('renders children, sends requests with no token, and keeps logout() a no-op', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { adapter, attempts } = recordingAdapter()
      render(appTree(<><div>Workspace</div><LogoutButton /></>))

      await api.get('/notes/', { adapter })
      fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

      expect(screen.getByText('Workspace')).toBeInTheDocument()
      expect(attempts).toEqual([{ account: 'none', body: null }])
      expect(clerk.signOut).not.toHaveBeenCalled()
      expect(getPageSnapshot().closedReason).toBeNull()
      warn.mockRestore()
    })

    it('reads navigation state written through the helper once main.tsx has recorded the dev user', () => {
      recordPageOwner(DEV_USER_ID)
      function Probe(): ReactNode {
        const state = useOwnedLocationState<{ returnTo?: string }>()
        return <span data-testid="return-to">{state?.returnTo ?? 'none'}</span>
      }
      function Opener(): ReactNode {
        const navigate = useNavigate()
        const open = (): void => {
          navigate('/app/notes/1', { state: withPageOwner({ returnTo: '/app/content' }) })
        }
        return <button type="button" onClick={open}>Open note</button>
      }
      render(appTree(
        <Routes>
          <Route path="/app/content" element={<Opener />} />
          <Route path="/app/notes/1" element={<Probe />} />
        </Routes>,
        '/app/content',
      ))

      fireEvent.click(screen.getByRole('button', { name: 'Open note' }))

      expect(screen.getByTestId('return-to')).toHaveTextContent('/app/content')
      expect(getPageSnapshot()).toMatchObject({ ownerId: 'dev-user', closedReason: null })
    })

    it('shows the neutral screen when the browser sets a dev-mode page aside', () => {
      // main.tsx records dev-user before the first render.
      recordPageOwner(DEV_USER_ID)
      render(appTree(<div>Workspace</div>))
      act(() => {
        const event = new Event('pagehide')
        Object.defineProperty(event, 'persisted', { value: true })
        window.dispatchEvent(event)
      })

      expect(screen.queryByText('Workspace')).toBeNull()
      expect(screen.getAllByText('Reloading...').length).toBeGreaterThan(0)
    })
  })
})
