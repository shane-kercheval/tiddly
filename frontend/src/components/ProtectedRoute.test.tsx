/**
 * Tests for ProtectedRoute's non-happy branches — most importantly the auth
 * error screen, which regressed to dead code once during the Clerk swap
 * (the seam hardcoded error: null) and got no test to catch it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { ProtectedRoute } from './ProtectedRoute'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'

vi.mock('../config', () => ({
  isDevMode: false,
  config: { apiUrl: 'http://localhost:8000' },
}))

let mockAuthStatus: {
  isAuthenticated: boolean
  isLoading: boolean
  error: Error | null
  userId: string | null
  userEmail: string | null
} = { isAuthenticated: true, isLoading: false, error: null, userId: 'u', userEmail: null }
vi.mock('../hooks/useAuthStatus', () => ({ useAuthStatus: () => mockAuthStatus }))

function renderRoute(): void {
  render(
    <MemoryRouter>
      <ProtectedRoute />
    </MemoryRouter>
  )
}

function LandingProbe(): React.ReactElement {
  const location = useLocation()
  return (
    <div>
      <span>landing-page</span>
      <span data-testid="landing-search">{location.search}</span>
      <span data-testid="landing-hash">{location.hash}</span>
      <span data-testid="landing-state">{JSON.stringify(location.state)}</span>
    </div>
  )
}

/** Full route tree so navigation-vs-stay is observable. */
function AppTree(): React.ReactElement {
  return (
    <Routes>
      <Route path="/" element={<LandingProbe />} />
      <Route element={<ProtectedRoute />}>
        <Route path="/app" element={<div>app-content</div>} />
        <Route path="/app/delete-account" element={<div>delete-account-page</div>} />
        <Route path="/app/settings/tokens" element={<div>tokens-page</div>} />
      </Route>
    </Routes>
  )
}

describe('ProtectedRoute', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSessionExpiryStore.setState({
      expired: false,
      deliberateLogout: false,
      pending: [],
      deletionPending: false,
      deletingUserId: null,
    })
    mockAuthStatus = {
      isAuthenticated: true,
      isLoading: false,
      error: null,
      userId: 'u',
      userEmail: null,
    }
  })

  it('bounces a cold unauthenticated visit to the landing page with returnTo and auto-open state', () => {
    mockAuthStatus = { ...mockAuthStatus, isAuthenticated: false }
    render(
      <MemoryRouter initialEntries={['/app']}>
        <AppTree />
      </MemoryRouter>
    )
    expect(screen.getByText('landing-page')).toBeInTheDocument()
    expect(screen.getByTestId('landing-search').textContent).toBe('?returnTo=%2Fapp')
    expect(screen.getByTestId('landing-state').textContent).toBe('{"autoOpenSignIn":true}')
  })

  it('encodes pathname, query string, and hash into returnTo on a cold unauthenticated visit', () => {
    mockAuthStatus = { ...mockAuthStatus, isAuthenticated: false }
    render(
      <MemoryRouter initialEntries={['/app/settings/tokens?x=1#y']}>
        <AppTree />
      </MemoryRouter>
    )
    expect(screen.getByText('landing-page')).toBeInTheDocument()
    expect(screen.getByTestId('landing-search').textContent).toBe(
      '?returnTo=%2Fapp%2Fsettings%2Ftokens%3Fx%3D1%23y',
    )
    expect(screen.getByTestId('landing-hash').textContent).toBe('')
    expect(screen.getByTestId('landing-state').textContent).toBe('{"autoOpenSignIn":true}')
  })

  it('stays mounted and raises the expiry dialog when the session dies mid-use', () => {
    // The plan M3 step-7 contract: becoming signed-out must never navigate —
    // caught live in the rehearsal when a revoked session bounced the user
    // (and their unsaved editor) to the landing page.
    const { rerender } = render(
      <MemoryRouter initialEntries={['/app']}>
        <AppTree />
      </MemoryRouter>
    )
    expect(screen.getByText('app-content')).toBeInTheDocument()

    mockAuthStatus = { ...mockAuthStatus, isAuthenticated: false }
    rerender(
      <MemoryRouter initialEntries={['/app']}>
        <AppTree />
      </MemoryRouter>
    )
    expect(screen.getByText('app-content')).toBeInTheDocument()
    expect(screen.queryByText('landing-page')).toBeNull()
    expect(useSessionExpiryStore.getState().expired).toBe(true)
  })

  it('deliberate logout still navigates away to plain / with no returnTo instead of raising the dialog', () => {
    const { rerender } = render(
      <MemoryRouter initialEntries={['/app/settings/tokens?x=1#y']}>
        <AppTree />
      </MemoryRouter>
    )
    expect(screen.getByText('tokens-page')).toBeInTheDocument()

    act(() => {
      useSessionExpiryStore.getState().beginDeliberateLogout()
    })
    mockAuthStatus = { ...mockAuthStatus, isAuthenticated: false }
    rerender(
      <MemoryRouter initialEntries={['/app/settings/tokens?x=1#y']}>
        <AppTree />
      </MemoryRouter>
    )
    expect(screen.getByText('landing-page')).toBeInTheDocument()
    expect(screen.getByTestId('landing-search').textContent).toBe('')
    expect(screen.getByTestId('landing-hash').textContent).toBe('')
    expect(screen.getByTestId('landing-state').textContent).toBe('null')
    expect(useSessionExpiryStore.getState().expired).toBe(false)
  })

  it('fresh signed-out mount with deliberateLogout already set goes to plain / without returnTo or expiry', () => {
    useSessionExpiryStore.getState().beginDeliberateLogout()
    mockAuthStatus = { ...mockAuthStatus, isAuthenticated: false }
    render(
      <MemoryRouter initialEntries={['/app/settings/tokens?x=1#y']}>
        <AppTree />
      </MemoryRouter>
    )
    expect(screen.getByText('landing-page')).toBeInTheDocument()
    expect(screen.getByTestId('landing-search').textContent).toBe('')
    expect(screen.getByTestId('landing-hash').textContent).toBe('')
    expect(screen.getByTestId('landing-state').textContent).toBe('null')
    expect(useSessionExpiryStore.getState().expired).toBe(false)
  })

  it('holds the deleting account even when terminal logout begins', () => {
    mockAuthStatus = { ...mockAuthStatus, userId: 'userA' }
    const tree = (): React.ReactElement => (
      <MemoryRouter initialEntries={['/app/delete-account']}><AppTree /></MemoryRouter>
    )
    const { rerender } = render(tree())
    act(() => useSessionExpiryStore.setState({ deletionPending: true, deletingUserId: 'userA' }))

    mockAuthStatus = { ...mockAuthStatus, isAuthenticated: false, userId: null }
    rerender(tree())
    expect(screen.getByText('delete-account-page')).toBeInTheDocument()
    expect(useSessionExpiryStore.getState().expired).toBe(false)

    act(() => useSessionExpiryStore.getState().beginDeliberateLogout())
    expect(screen.getByText('delete-account-page')).toBeInTheDocument()
    expect(screen.queryByText('landing-page')).not.toBeInTheDocument()
    expect(useSessionExpiryStore.getState().expired).toBe(false)
  })

  it('does not suppress expiry on another protected page for the deleting sender', () => {
    mockAuthStatus = { ...mockAuthStatus, userId: 'userA' }
    const tree = (): React.ReactElement => (
      <MemoryRouter initialEntries={['/app/settings/tokens']}><AppTree /></MemoryRouter>
    )
    const { rerender } = render(tree())
    act(() => useSessionExpiryStore.setState({ deletionPending: true, deletingUserId: 'userA' }))

    mockAuthStatus = { ...mockAuthStatus, isAuthenticated: false, userId: null }
    rerender(tree())

    expect(screen.getByText('tokens-page')).toBeInTheDocument()
    expect(useSessionExpiryStore.getState().expired).toBe(true)
  })

  it("raises expiry when B loses its session while A's deletion is pending", () => {
    useSessionExpiryStore.setState({ deletionPending: true, deletingUserId: 'userA' })
    mockAuthStatus = { ...mockAuthStatus, userId: 'userB' }
    const tree = (): React.ReactElement => (
      <MemoryRouter initialEntries={['/app']}><AppTree /></MemoryRouter>
    )
    const { rerender } = render(tree())
    mockAuthStatus = { ...mockAuthStatus, isAuthenticated: false, userId: null }
    rerender(tree())

    expect(screen.getByText('app-content')).toBeInTheDocument()
    expect(useSessionExpiryStore.getState().expired).toBe(true)
  })

  it('shows the loading spinner while auth initializes', () => {
    mockAuthStatus = { ...mockAuthStatus, isAuthenticated: false, isLoading: true }
    renderRoute()
    expect(screen.getByText('Authenticating...')).toBeInTheDocument()
  })

  it('shows the recovery screen when the auth provider fails to initialize', () => {
    // The seam reports errors only on hard init failure (clerk.status ===
    // 'error'), with isLoading forced false so this branch is reachable.
    mockAuthStatus = {
      ...mockAuthStatus,
      isAuthenticated: false,
      isLoading: false,
      error: new Error('Authentication service failed to load. Please try again.'),
    }
    renderRoute()
    expect(screen.getByText('Authentication Error')).toBeInTheDocument()
    expect(
      screen.getByText('Authentication service failed to load. Please try again.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeInTheDocument()
  })
})
