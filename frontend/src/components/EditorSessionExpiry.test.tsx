/**
 * An open note, prompt, or bookmark keeps its form behind the session-expired
 * dialog, and the same CodeMirror view, with its cursor and undo history, is
 * there after the same account signs back in. Runs the real AuthProvider,
 * ProtectedRoute, limits hook, and editor over a mocked Clerk.
 * AccountBoundary.test.tsx covers the same expiry with a plain input, which
 * reads no limits.
 *
 * With the form on the page, the save shortcut works behind the dialog, so the
 * last two cases cover a save started there.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { AxiosError, type AxiosAdapter, type AxiosResponse } from 'axios'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { EditorView } from '@codemirror/view'
import { undo, undoDepth } from '@codemirror/commands'
import { AuthProvider } from './AuthProvider'
import { Bookmark } from './Bookmark'
import { Note } from './Note'
import { Prompt } from './Prompt'
import { ProtectedRoute } from './ProtectedRoute'
import { SessionExpiryGuard } from './SessionExpiredDialog'
import { queryClient } from '../queryClient'
import { api } from '../services/api'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import type {
  Bookmark as BookmarkType, Note as NoteType, NoteCreate, NoteUpdate, Prompt as PromptType, UserLimits,
} from '../types'

vi.unmock('../hooks/useAuthStatus')
vi.unmock('../hooks/useAuthActions')
vi.unmock('../hooks/useLimits')

vi.mock('../config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config')>()
  return { ...actual, config: { ...actual.config, clerk: { publishableKey: 'pk_test_fixture' } }, isDevMode: false }
})

vi.mock('../utils/replaceLocation', () => ({ replaceLocation: vi.fn(), reloadPage: vi.fn() }))

vi.mock('../hooks/useContentQuery', () => ({
  useContentQuery: () => ({ data: null, isFetching: false }),
  contentKeys: { all: ['content'], lists: () => ['content', 'list'], view: () => ['content', 'list', 'active'], list: () => ['content', 'list', 'active'] },
}))

const clerk = vi.hoisted(() => {
  const state = { userId: 'userA' as string | null }
  const token = (userId: string): string => `test.${btoa(JSON.stringify({ sub: userId }))}.test`
  // One identity for the life of the file, as Clerk's useCallback gives it.
  const getToken = vi.fn(async (): Promise<string | null> => (state.userId ? token(state.userId) : null))
  const instance = {
    get user() { return state.userId ? { id: state.userId } : null },
    signOut: vi.fn(async (): Promise<void> => {}),
    openSignIn: vi.fn(),
    openSignUp: vi.fn(),
    status: 'ready',
  }
  return { state, token, getToken, instance }
})

vi.mock('@clerk/clerk-react', () => ({
  ClerkProvider: ({ children }: { children: ReactNode }) => children,
  SignIn: () => <div data-testid="clerk-sign-in" />,
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: clerk.state.userId !== null,
    userId: clerk.state.userId,
    sessionId: clerk.state.userId ? `session-${clerk.state.userId}` : null,
    getToken: clerk.getToken,
  }),
  useClerk: () => clerk.instance,
  useSession: () => ({ session: null }),
  useUser: () => ({
    user: clerk.state.userId
      ? { id: clerk.state.userId, primaryEmailAddress: { emailAddress: `${clerk.state.userId}@example.com` }, emailAddresses: [] }
      : null,
  }),
}))

const LIMITS: UserLimits = {
  tier: 'pro',
  max_bookmarks: 1000,
  max_notes: 1000,
  max_prompts: 100,
  max_pats: 10,
  max_title_length: 500,
  max_description_length: 1000,
  max_tag_name_length: 50,
  max_bookmark_content_length: 512000,
  max_note_content_length: 500000,
  max_prompt_content_length: 100000,
  max_url_length: 2000,
  max_prompt_name_length: 100,
  max_argument_name_length: 100,
  max_argument_description_length: 1000,
  rate_read_per_minute: 60,
  rate_read_per_day: 1000,
  rate_write_per_minute: 60,
  rate_write_per_day: 1000,
  rate_sensitive_per_minute: 60,
  rate_sensitive_per_day: 1000,
  rate_ai_per_minute: 60,
  rate_ai_per_day: 1000,
  rate_ai_byok_per_minute: 60,
  rate_ai_byok_per_day: 1000,
  max_relationships_per_entity: 50,
  history_retention_days: 30,
  max_history_per_entity: 100,
}

const SAVED = 'saved line'
const TYPED = 'typed while signed in\n'
const CURSOR = 7

const item = {
  description: '',
  tags: [],
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
  last_used_at: '2024-01-01T00:00:00Z',
  deleted_at: null,
  archived_at: null,
  content_preview: null,
  is_public: false,
  public_token: null,
  content: SAVED,
}
const note: NoteType = { ...item, id: 'note-1', title: 'A note' }
const prompt: PromptType = { ...item, id: 'prompt-1', name: 'a-prompt', title: 'A prompt', arguments: [] }
const bookmark: BookmarkType = { ...item, id: 'bookmark-1', url: 'https://example.com/', title: 'A bookmark', summary: null }

const callbacks = { tagSuggestions: [], onSave: vi.fn(), onClose: vi.fn() }

const LIMITS_URL = '/users/me/limits'
const NOTE_URL = `/notes/${note.id}`
const NOTE_DRAFT_KEY = `tiddly:u:userA:draft:note:${note.id}`
/** The interval at which useDraftAutosave writes a changed form to storage. */
const DRAFT_INTERVAL_MS = 2000

/** The account each request's token belongs to, by URL, in the order sent. */
let requests: { url: string | undefined; account: string }[] = []

/** Answers 401 to a request with no token, as the API does. */
const adapter: AxiosAdapter = async (config) => {
  const authorization = config.headers.get('Authorization')
  const account = ['userA', 'userB'].find((userId) => authorization === `Bearer ${clerk.token(userId)}`) ?? 'none'
  requests.push({ url: config.url, account })
  const respond = (status: number, data: unknown = {}): AxiosResponse => (
    { data, status, statusText: '', headers: {}, config }
  )
  if (account === 'none') throw new AxiosError('Unauthorized', undefined, config, undefined, respond(401))
  if (config.url === LIMITS_URL) return respond(200, LIMITS)
  if (config.url === NOTE_URL) return respond(200, note)
  return respond(404)
}

/** The request of the save the note editor started, for the test to await. */
let save: Promise<unknown> | undefined

function saveThroughApi(data: NoteCreate | NoteUpdate): Promise<void> {
  const request = api.patch(NOTE_URL, data)
  save = request
  // Note rethrows a failed save from its submit handler, which nothing awaits, so a failed save stays pending here.
  return request.then(() => undefined, () => new Promise<void>(() => {}))
}

function savingNote(): ReactNode {
  return <Note note={note} {...callbacks} onSave={saveThroughApi} />
}

function storedDraftContent(): string | null {
  const stored = localStorage.getItem(NOTE_DRAFT_KEY)
  return stored === null ? null : (JSON.parse(stored) as { data: { content: string } }).data.content
}

function signInAs(userId: string | null): void {
  clerk.state.userId = userId
}

function appTree(editor: ReactNode): ReactNode {
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/app/item']}>
        <AuthProvider>
          <SessionExpiryGuard />
          <Routes>
            <Route element={<ProtectedRoute />}>
              <Route path="/app/item" element={editor} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function editorView(container: HTMLElement): EditorView {
  const content = container.querySelector<HTMLElement>('.cm-content')
  expect(content, 'the CodeMirror editor is on the page').not.toBeNull()
  return EditorView.findFromDOM(content!)!
}

/**
 * Types into the editor, ends the session, signs the same account back in, and
 * checks the editor at each step. `showEditor` opens an editor that starts hidden.
 */
async function expectEditorSurvivesExpiry(
  renderEditor: () => ReactNode,
  showEditor?: () => Promise<void>,
): Promise<void> {
  const { container, rerender } = render(appTree(renderEditor()))
  await showEditor?.()
  await waitFor(() => expect(container.querySelector('.cm-content')).not.toBeNull())
  const view = editorView(container)
  act(() => { view.dispatch({ changes: { from: 0, insert: TYPED } }) })
  act(() => { view.dispatch({ selection: { anchor: CURSOR } }) })
  const depth = undoDepth(view.state)
  expect(depth).toBeGreaterThan(0)

  signInAs(null)
  rerender(appTree(renderEditor()))

  expect(screen.getByText('Your session expired')).toBeInTheDocument()
  expect(editorView(container)).toBe(view)
  expect(view.state.doc.toString()).toBe(TYPED + SAVED)

  signInAs('userA')
  rerender(appTree(renderEditor()))

  expect(screen.queryByText('Your session expired')).toBeNull()
  const after = editorView(container)
  expect(after).toBe(view)
  expect(after.state.doc.toString()).toBe(TYPED + SAVED)
  expect(after.state.selection.main.head).toBe(CURSOR)
  expect(undoDepth(after.state)).toBe(depth)
  act(() => { undo(after) })
  expect(after.state.doc.toString()).toBe(SAVED)
  expect(requests).toEqual([{ url: LIMITS_URL, account: 'userA' }])
}

/** Ends the session and presses the save shortcut while the dialog is open. The API answers 401 and the request is held. */
async function saveBehindDialog(rerender: (ui: ReactNode) => void): Promise<void> {
  signInAs(null)
  rerender(appTree(savingNote()))
  expect(screen.getByText('Your session expired')).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 's', metaKey: true })
  await waitFor(() => expect(useSessionExpiryStore.getState().pending).toHaveLength(1))
  expect(requests).toEqual([{ url: LIMITS_URL, account: 'userA' }, { url: NOTE_URL, account: 'none' }])
}

describe('an open editor through a session expiry', () => {
  const realAdapter = api.defaults.adapter

  beforeEach(() => {
    vi.clearAllMocks()
    signInAs('userA')
    requests = []
    save = undefined
    api.defaults.adapter = adapter
    useSessionExpiryStore.setState(useSessionExpiryStore.getInitialState(), true)
    localStorage.clear()
    queryClient.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
    api.defaults.adapter = realAdapter
    useSessionExpiryStore.getState().reset()
  })

  it('keeps the note editor, its cursor, and its undo history when the same account signs back in', async () => {
    await expectEditorSurvivesExpiry(() => <Note note={note} {...callbacks} />)
  })

  it('keeps the prompt editor, its cursor, and its undo history when the same account signs back in', async () => {
    await expectEditorSurvivesExpiry(() => <Prompt prompt={prompt} {...callbacks} />)
  })

  it('keeps the bookmark editor, its cursor, and its undo history when the same account signs back in', async () => {
    await expectEditorSurvivesExpiry(
      () => <Bookmark bookmark={bookmark} {...callbacks} />,
      async () => { fireEvent.click(await screen.findByRole('button', { name: 'Page Content' })) },
    )
  })

  it("closes the page and drops the owner's limits when a different account signs in", async () => {
    const { container, rerender } = render(appTree(<Note note={note} {...callbacks} />))
    await waitFor(() => expect(container.querySelector('.cm-content')).not.toBeNull())
    signInAs(null)
    rerender(appTree(<Note note={note} {...callbacks} />))

    signInAs('userB')
    rerender(appTree(<Note note={note} {...callbacks} />))

    expect(screen.getByText('Switching accounts...')).toBeInTheDocument()
    expect(container.querySelector('.cm-content')).toBeNull()
    expect(queryClient.getQueryCache().getAll()).toEqual([])
    expect(requests).toEqual([{ url: LIMITS_URL, account: 'userA' }])
  })

  it('sends a save pressed behind the dialog once, as the same account, after it signs back in', async () => {
    const { container, rerender } = render(appTree(savingNote()))
    await waitFor(() => expect(container.querySelector('.cm-content')).not.toBeNull())
    const view = editorView(container)
    // Only the interval is faked, and only until the draft is written: waitFor polls on a real one.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    act(() => { view.dispatch({ changes: { from: 0, insert: TYPED } }) })
    act(() => { vi.advanceTimersByTime(DRAFT_INTERVAL_MS) })
    vi.useRealTimers()
    expect(storedDraftContent()).toBe(TYPED + SAVED)
    await saveBehindDialog(rerender)

    signInAs('userA')
    rerender(appTree(savingNote()))

    // First, so a save that is never sent again fails here and not at the test's time limit.
    await waitFor(() => expect(requests).toHaveLength(3))
    await expect(save).resolves.toMatchObject({ status: 200 })
    expect(requests).toEqual([
      { url: LIMITS_URL, account: 'userA' },
      { url: NOTE_URL, account: 'none' },
      { url: NOTE_URL, account: 'userA' },
    ])
    await waitFor(() => expect(storedDraftContent()).toBeNull())
    expect(screen.queryByText('Your session expired')).toBeNull()
    expect(editorView(container)).toBe(view)
  })

  it('never sends a save pressed behind the dialog as a different account, and keeps the text as a draft', async () => {
    const { container, rerender } = render(appTree(savingNote()))
    await waitFor(() => expect(container.querySelector('.cm-content')).not.toBeNull())
    act(() => { editorView(container).dispatch({ changes: { from: 0, insert: TYPED } }) })
    expect(storedDraftContent()).toBeNull()
    await saveBehindDialog(rerender)

    signInAs('userB')
    rerender(appTree(savingNote()))

    await expect(save).rejects.toMatchObject({ response: { status: 401 } })
    expect(screen.getByText('Switching accounts...')).toBeInTheDocument()
    expect(requests).toEqual([{ url: LIMITS_URL, account: 'userA' }, { url: NOTE_URL, account: 'none' }])
    expect(storedDraftContent()).toBe(TYPED + SAVED)
  })
})
