import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Outlet } from 'react-router-dom'
import { useSessionExpiryStore } from './stores/sessionExpiryStore'
import { runAccountDeletedTeardown } from './utils/accountDeletedTeardown'
import { replaceLocation } from './utils/replaceLocation'

vi.mock('./utils/replaceLocation', () => ({ replaceLocation: vi.fn() }))

const authFixture = vi.hoisted(() => ({ devMode: true, signedIn: false }))

vi.mock('./components/AuthProvider', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
}))

vi.mock('./hooks/useAuthStatus', () => ({
  useAuthStatus: () => ({
    isAuthenticated: authFixture.signedIn,
    isLoading: false,
    error: null,
    userId: authFixture.signedIn ? 'userA' : null,
    userEmail: null,
  }),
}))

vi.mock('./pages/LandingPage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pages/LandingPage')>()
  return {
    LandingPage: () => authFixture.devMode ? <actual.LandingPage /> : <div>Signed-out landing page</div>,
  }
})

vi.mock('./components/AppLayout', () => ({
  AppLayout: () => <div data-testid="app-layout"><Outlet /></div>,
}))

// Mock all modules that make network requests or have complex dependencies
vi.mock('./hooks/useBookmarks', () => ({
  useBookmarks: () => ({
    bookmarks: [],
    total: 0,
    isLoading: false,
    error: null,
    hasInitiallyLoaded: true,
    fetchBookmarks: vi.fn(),
    fetchBookmark: vi.fn(),
    createBookmark: vi.fn(),
    updateBookmark: vi.fn(),
    deleteBookmark: vi.fn(),
    restoreBookmark: vi.fn(),
    archiveBookmark: vi.fn(),
    unarchiveBookmark: vi.fn(),
    fetchMetadata: vi.fn(),
    trackBookmarkUsage: vi.fn(),
    clearError: vi.fn(),
  }),
}))

vi.mock('./hooks/useBookmarksQuery', () => ({
  useBookmarksQuery: () => ({
    data: { items: [], total: 0, offset: 0, limit: 20, has_more: false },
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  }),
}))

vi.mock('./hooks/useBookmarkMutations', () => ({
  useCreateBookmark: () => ({ mutateAsync: vi.fn() }),
  useUpdateBookmark: () => ({ mutateAsync: vi.fn() }),
  useDeleteBookmark: () => ({ mutateAsync: vi.fn() }),
  useRestoreBookmark: () => ({ mutateAsync: vi.fn() }),
  useArchiveBookmark: () => ({ mutateAsync: vi.fn() }),
  useUnarchiveBookmark: () => ({ mutateAsync: vi.fn() }),
}))

vi.mock('./hooks/useNoteMutations', () => ({
  useCreateNote: () => ({ mutateAsync: vi.fn() }),
  useUpdateNote: () => ({ mutateAsync: vi.fn() }),
  useDeleteNote: () => ({ mutateAsync: vi.fn() }),
  useRestoreNote: () => ({ mutateAsync: vi.fn() }),
  useArchiveNote: () => ({ mutateAsync: vi.fn() }),
  useUnarchiveNote: () => ({ mutateAsync: vi.fn() }),
}))

vi.mock('./hooks/usePromptMutations', () => ({
  useCreatePrompt: () => ({ mutateAsync: vi.fn() }),
  useUpdatePrompt: () => ({ mutateAsync: vi.fn() }),
  useDeletePrompt: () => ({ mutateAsync: vi.fn() }),
  useRestorePrompt: () => ({ mutateAsync: vi.fn() }),
  useArchivePrompt: () => ({ mutateAsync: vi.fn() }),
  useUnarchivePrompt: () => ({ mutateAsync: vi.fn() }),
}))

vi.mock('./hooks/useContentQuery', () => ({
  useContentQuery: () => ({
    data: { items: [], total: 0, offset: 0, limit: 20, has_more: false },
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  }),
}))

vi.mock('./stores/tagsStore', () => ({
  useTagsStore: (selector?: (state: Record<string, unknown>) => unknown) => {
    const state = {
      tags: [],
      isLoading: false,
      error: null,
      fetchTags: vi.fn(),
      clearError: vi.fn(),
    }
    return selector ? selector(state) : state
  },
}))

vi.mock('./stores/settingsStore', () => ({
  useSettingsStore: (selector?: (state: Record<string, unknown>) => unknown) => {
    const state = {
      sidebar: {
        version: 1,
        items: [
          { type: 'builtin', key: 'all', name: 'All Content' },
          { type: 'builtin', key: 'archived', name: 'Archived' },
          { type: 'builtin', key: 'trash', name: 'Trash' },
        ],
      },
      fetchSidebar: vi.fn(),
    }
    return selector ? selector(state) : state
  },
}))

vi.mock('./stores/sidebarStore', () => ({
  useSidebarStore: (selector?: (state: Record<string, unknown>) => unknown) => {
    const state = {
      isCollapsed: false,
      isMobileOpen: false,
      expandedSections: ['settings'],
      collapsedGroupIds: [],
      toggleCollapse: vi.fn(),
      toggleMobile: vi.fn(),
      closeMobile: vi.fn(),
      toggleSection: vi.fn(),
      toggleGroup: vi.fn(),
      isGroupCollapsed: () => false,
    }
    return selector ? selector(state) : state
  },
}))

vi.mock('./stores/filtersStore', () => ({
  useFiltersStore: (selector?: (state: Record<string, unknown>) => unknown) => {
    const state = {
      filters: [],
      isLoading: false,
      error: null,
      fetchFilters: vi.fn(),
      createFilter: vi.fn(),
      updateFilter: vi.fn(),
      deleteFilter: vi.fn(),
    }
    return selector ? selector(state) : state
  },
}))

// Mock the config module to control isDevMode
vi.mock('./config', () => ({
  config: {
    apiUrl: 'http://localhost:8000',
  },
  get isDevMode() { return authFixture.devMode },
}))

vi.mock('./components/SessionExpiredDialog', () => ({
  SessionExpiryGuard: () => <div data-testid="session-expiry-guard" />,
}))

// Must import App AFTER mocks are set up
import App from './App'

describe('App', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authFixture.devMode = true
    authFixture.signedIn = false
  })

  it('should render and redirect to content page in dev mode', async () => {
    render(<App />)

    // In dev mode, the landing page redirects to content
    // Wait for the redirect and content page to appear
    await waitFor(
      () => {
        expect(screen.getByPlaceholderText('Search All Content...')).toBeInTheDocument()
      },
      { timeout: 3000 }
    )
  })

  it('should show sidebar navigation items', async () => {
    render(<App />)

    await waitFor(
      () => {
        // Sidebar has "All Content" builtin navigation item
        expect(screen.getAllByText('All Content').length).toBeGreaterThanOrEqual(1)
      },
      { timeout: 3000 }
    )
  })

  it('should show quick-add menu', async () => {
    render(<App />)

    await waitFor(
      () => {
        // Quick-add menu trigger button
        expect(screen.getByTestId('quick-add-menu-trigger')).toBeInTheDocument()
      },
      { timeout: 3000 }
    )
  })

  it('should show empty state when no content exists', async () => {
    render(<App />)

    await waitFor(
      () => {
        expect(screen.getByText('No content yet')).toBeInTheDocument()
      },
      { timeout: 3000 }
    )
  })

  async function navigateBrowser(path: string): Promise<void> {
    await act(async () => {
      window.history.pushState({}, '', path)
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
  }

  it('wires the standalone delete page beneath AppLayout without the app shell', async () => {
    render(<App />)
    const previous = window.location.pathname
    try {
      await navigateBrowser('/app/delete-account')
      expect(await screen.findByRole('heading', { name: 'Delete account' })).toBeInTheDocument()
      expect(within(screen.getByTestId('app-layout')).getByRole('heading', { name: 'Delete account' })).toBeInTheDocument()
      expect(screen.queryByTestId('quick-add-menu-trigger')).not.toBeInTheDocument()
      expect(screen.queryByPlaceholderText('Search All Content...')).not.toBeInTheDocument()
    } finally {
      await navigateBrowser(previous)
    }
  })

  it('requires sign-in for the deletion page but keeps confirmation public', async () => {
    authFixture.devMode = false
    render(<App />)
    const previous = window.location.pathname
    try {
      await navigateBrowser('/app/delete-account')
      await waitFor(() => expect(window.location.pathname).toBe('/'))
      expect(new URLSearchParams(window.location.search).get('returnTo')).toBe('/app/delete-account')
      expect(screen.getByText('Signed-out landing page')).toBeInTheDocument()

      await navigateBrowser('/account-deleted')
      expect(await screen.findByRole('heading', { name: 'Account deleted' })).toBeInTheDocument()
      expect(window.location.pathname).toBe('/account-deleted')
      expect(screen.queryByTestId('app-layout')).not.toBeInTheDocument()
    } finally {
      authFixture.devMode = true
      await navigateBrowser(previous)
    }
  })

  it.each(['/app/delete-account', '/privacy'])('offers a focused confirmation link when replacement fails on %s', async (path) => {
    render(<App />)
    const previous = window.location.pathname
    const clerk = {
      user: null as { id: string } | null,
      addListener: vi.fn(() => () => {}),
      signOut: vi.fn().mockResolvedValue(undefined),
    }
    vi.mocked(replaceLocation).mockImplementationOnce(() => { throw new Error('Replacement blocked') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await navigateBrowser(path)
      await act(async () => { await runAccountDeletedTeardown({ targetUserId: 'userA', clerk }) })

      expect(window.location.pathname).toBe(path)
      expect(screen.getByRole('heading', { name: 'Account deleted' })).toHaveFocus()
      expect(document.title).toBe('Account deleted - Tiddly')
      expect(screen.getByRole('link', { name: 'Open the confirmation page' })).toHaveAttribute('href', '/account-deleted')
      expect(screen.queryByTestId('session-expiry-guard')).not.toBeInTheDocument()
    } finally {
      warn.mockRestore()
      act(() => window.dispatchEvent(new Event('pagehide')))
      useSessionExpiryStore.setState({ deletionConfirmation: null })
      await navigateBrowser(previous)
    }
  })

  it('clears the root notice when a different account becomes active after replacement starts', async () => {
    authFixture.devMode = false
    render(<App />)
    const previous = window.location.pathname
    type User = { id: string } | null
    let identityChanged!: (resources: { user: User }) => void
    const stopListening = vi.fn()
    const clerk = {
      user: null as User,
      addListener: (listener: typeof identityChanged) => {
        identityChanged = listener
        return stopListening
      },
      signOut: vi.fn().mockResolvedValue(undefined),
    }
    try {
      await navigateBrowser('/')
      await act(async () => { await runAccountDeletedTeardown({ targetUserId: 'userA', clerk }) })
      expect(screen.getByRole('heading', { name: 'Account deleted' })).not.toHaveFocus()
      expect(useSessionExpiryStore.getState().deletionConfirmation).toEqual({ leaving: true })

      act(() => {
        clerk.user = { id: 'userB' }
        identityChanged({ user: clerk.user })
      })
      expect(stopListening).toHaveBeenCalledOnce()
      expect(useSessionExpiryStore.getState().deletionConfirmation).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Account deleted' })).not.toBeInTheDocument()
      expect(screen.getByText('Signed-out landing page')).toBeInTheDocument()
    } finally {
      act(() => window.dispatchEvent(new Event('pagehide')))
      authFixture.devMode = true
      await navigateBrowser(previous)
    }
  })

  it('does not expose a public unconfirmed-deletion view', async () => {
    render(<App />)
    expect(screen.getByTestId('session-expiry-guard')).toBeInTheDocument()
    const previous = window.location.pathname
    try {
      await act(async () => {
        window.history.pushState({}, '', '/account-deletion-unconfirmed')
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
      expect(await screen.findByText('404 Not Found')).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Deletion could not be confirmed' })).not.toBeInTheDocument()
    } finally {
      await act(async () => {
        window.history.pushState({}, '', previous)
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
    }
  })

})
