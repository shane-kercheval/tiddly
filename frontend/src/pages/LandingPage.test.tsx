import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes, useLocation, type InitialEntry } from 'react-router-dom'
import type { ReactNode } from 'react'
import { LandingPage } from './LandingPage'
import { ProtectedRoute } from '../components/ProtectedRoute'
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
} = {
  isAuthenticated: false,
  isLoading: false,
  error: null,
  userId: null,
  userEmail: null,
}
vi.mock('../hooks/useAuthStatus', () => ({ useAuthStatus: () => mockAuthStatus }))

const mockLogin = vi.fn()
vi.mock('../hooks/useAuthActions', () => ({
  useAuthActions: () => ({ login: mockLogin, logout: vi.fn() }),
}))

vi.mock('../components/PromptMCPAnimation', () => ({
  PromptMCPAnimation: () => <div data-testid="prompt-animation" />,
}))
vi.mock('../components/NoteMCPAnimation', () => ({
  NoteMCPAnimation: () => <div data-testid="note-animation" />,
}))
vi.mock('../components/ChromeExtensionAnimation', () => ({
  ChromeExtensionAnimation: () => <div data-testid="chrome-animation" />,
}))

const MOTION_PROPS = new Set([
  'initial', 'animate', 'exit', 'transition', 'variants',
  'whileHover', 'whileTap', 'whileFocus', 'whileDrag', 'whileInView',
  'layout', 'layoutId', 'onAnimationComplete',
])

vi.mock('motion/react', async () => {
  const React = await import('react')
  return {
    AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
    motion: new Proxy({}, {
      get: (_target: unknown, prop: string) =>
        React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
          const filtered: Record<string, unknown> = {}
          for (const [k, v] of Object.entries(props)) {
            if (!MOTION_PROPS.has(k)) filtered[k] = v
          }
          return React.createElement(prop, { ...filtered, ref })
        }),
    }),
  }
})

function LocationProbe(): ReactNode {
  const location = useLocation()
  return (
    <div data-testid="destination">
      {`${location.pathname}${location.search}${location.hash}`}
    </div>
  )
}

function LandingLocationProbe(): ReactNode {
  const location = useLocation()
  return (
    <>
      <div data-testid="landing-location">
        {`${location.pathname}${location.search}${location.hash}`}
      </div>
      <div data-testid="landing-state">{JSON.stringify(location.state)}</div>
    </>
  )
}

function renderLanding(entry: InitialEntry): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/app" element={<LocationProbe />} />
        <Route path="/app/*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  )
}

function withAutoOpen(search: string): InitialEntry {
  return { pathname: '/', search, state: { autoOpenSignIn: true } }
}

describe('LandingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSessionExpiryStore.setState({
      expired: false,
      deliberateLogout: false,
      deletionConfirmation: null,
      pending: [],
    })
    mockAuthStatus = {
      isAuthenticated: false,
      isLoading: false,
      error: null,
      userId: null,
      userEmail: null,
    }
  })

  describe('signed-in redirect', () => {
    beforeEach(() => {
      mockAuthStatus = {
        isAuthenticated: true,
        isLoading: false,
        error: null,
        userId: 'user_1',
        userEmail: 'user@example.com',
      }
    })

    it('navigates to a safe returnTo with query string and hash intact', () => {
      renderLanding(withAutoOpen('?returnTo=%2Fapp%2Fsettings%2Ftokens%3Fx%3D1%23y'))
      expect(screen.getByTestId('destination').textContent).toBe(
        '/app/settings/tokens?x=1#y',
      )
      expect(mockLogin).not.toHaveBeenCalled()
    })

    it('redirects to the target instead of / when signed in while deliberateLogout has not cleared yet', () => {
      useSessionExpiryStore.getState().beginDeliberateLogout()
      renderLanding(withAutoOpen('?returnTo=%2Fapp%2Fsettings%2Ftokens%3Fx%3D1%23y'))
      expect(screen.getByTestId('destination').textContent).toBe(
        '/app/settings/tokens?x=1#y',
      )
      expect(mockLogin).not.toHaveBeenCalled()
    })

    it('navigates to exact /app when returnTo is /app', () => {
      renderLanding('/?returnTo=%2Fapp')
      expect(screen.getByTestId('destination').textContent).toBe('/app')
    })

    it('rejects unsafe returnTo values and falls back to /app/content', () => {
      const unsafeTargets = [
        'https://evil.example.com/app/content',
        '//evil.example.com/app/content',
        '/app-anything',
        '/app/../privacy',
        '/privacy',
      ]

      for (const unsafe of unsafeTargets) {
        const { unmount } = renderLanding(`/?returnTo=${encodeURIComponent(unsafe)}`)
        expect(screen.getByTestId('destination').textContent).toBe('/app/content')
        unmount()
      }
    })

    it('defaults to /app/content when no returnTo is present', () => {
      renderLanding('/')
      expect(screen.getByTestId('destination').textContent).toBe('/app/content')
    })
  })

  describe('automatic sign-in modal after a protected-route redirect', () => {
    it('does not open sign-in twice when the effect reruns on the same mounted page', () => {
      const entry = withAutoOpen('?returnTo=%2Fapp%2Fdelete-account')
      const makeTree = (): ReactNode => (
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/app" element={<LocationProbe />} />
            <Route path="/app/*" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>
      )

      const { rerender } = render(makeTree())
      expect(mockLogin).toHaveBeenCalledTimes(1)
      expect(mockLogin).toHaveBeenCalledWith({
        mode: 'login',
        returnTo: '/app/delete-account',
      })

      // Toggle isLoading so useEffect dependencies genuinely change and the effect reruns.
      mockAuthStatus = { ...mockAuthStatus, isLoading: true }
      rerender(makeTree())
      mockAuthStatus = { ...mockAuthStatus, isLoading: false }
      rerender(makeTree())
      expect(mockLogin).toHaveBeenCalledTimes(1)
    })

    it('opens sign-in automatically for exact /app when arriving with auto-open state', () => {
      renderLanding(withAutoOpen('?returnTo=%2Fapp'))
      expect(mockLogin).toHaveBeenCalledTimes(1)
      expect(mockLogin).toHaveBeenCalledWith({ mode: 'login', returnTo: '/app' })
    })

    it('does not auto-open when arriving on /?returnTo=... with no navigation state (OAuth return / direct link)', () => {
      renderLanding('/?returnTo=%2Fapp%2Fdelete-account')
      expect(mockLogin).not.toHaveBeenCalled()
    })

    it('reopens sign-in on a second visit to the protected URL in the same tab after dismissing and leaving', async () => {
      const user = userEvent.setup()
      render(
        <MemoryRouter initialEntries={['/app/delete-account']}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route
              path="/docs"
              element={<Link to="/app/delete-account">Reopen delete account</Link>}
            />
            <Route element={<ProtectedRoute />}>
              <Route path="/app/delete-account" element={<div>delete-account</div>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      )

      expect(mockLogin).toHaveBeenCalledTimes(1)
      expect(mockLogin).toHaveBeenLastCalledWith({
        mode: 'login',
        returnTo: '/app/delete-account',
      })

      // Dismiss modal and leave the landing page, then visit the protected URL again.
      await user.click(screen.getAllByRole('link', { name: 'Docs' })[0])
      await user.click(screen.getByRole('link', { name: 'Reopen delete account' }))

      expect(mockLogin).toHaveBeenCalledTimes(2)
      expect(mockLogin).toHaveBeenLastCalledWith({
        mode: 'login',
        returnTo: '/app/delete-account',
      })
    })

    it('does not auto-open when returnTo is absent or unsafe even with auto-open state', () => {
      const { unmount } = renderLanding(withAutoOpen(''))
      expect(mockLogin).not.toHaveBeenCalled()
      unmount()

      renderLanding(withAutoOpen('?returnTo=https%3A%2F%2Fevil.example.com'))
      expect(mockLogin).not.toHaveBeenCalled()
    })

    it('does not auto-open while auth is loading', () => {
      mockAuthStatus = { ...mockAuthStatus, isLoading: true }
      renderLanding(withAutoOpen('?returnTo=%2Fapp%2Fdelete-account'))
      expect(mockLogin).not.toHaveBeenCalled()
    })

    it('does not auto-open when Clerk reports an error', () => {
      mockAuthStatus = {
        ...mockAuthStatus,
        isLoading: false,
        error: new Error('Authentication service failed to load. Please try again.'),
      }
      renderLanding(withAutoOpen('?returnTo=%2Fapp%2Fdelete-account'))
      expect(mockLogin).not.toHaveBeenCalled()
    })

    it('discards a restored target and flag on /?returnTo=... during deliberate logout', async () => {
      const user = userEvent.setup()
      useSessionExpiryStore.getState().beginDeliberateLogout()

      render(
        <MemoryRouter initialEntries={[withAutoOpen('?returnTo=%2Fapp%2Fdelete-account')]}>
          <Routes>
            <Route
              path="/"
              element={
                <>
                  <LandingPage />
                  <LandingLocationProbe />
                </>
              }
            />
            <Route path="/app/*" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>,
      )

      expect(mockLogin).not.toHaveBeenCalled()
      expect(screen.getByTestId('landing-location').textContent).toBe('/')
      expect(screen.getByTestId('landing-state').textContent).toBe('null')

      await user.click(screen.getByRole('button', { name: 'Log In' }))
      expect(mockLogin).toHaveBeenCalledTimes(1)
      expect(mockLogin).toHaveBeenCalledWith({ mode: 'login' })

      await user.click(screen.getAllByRole('button', { name: 'Get Started' })[0])
      expect(mockLogin).toHaveBeenCalledTimes(2)
      expect(mockLogin).toHaveBeenLastCalledWith({ mode: 'signup' })
    })
  })

  describe('Get Started buttons', () => {
    it('passes a safe returnTo from all three Get Started buttons even without auto-open state', async () => {
      const user = userEvent.setup()
      renderLanding('/?returnTo=%2Fapp%2Fdelete-account')

      const getStartedButtons = screen.getAllByRole('button', { name: 'Get Started' })
      expect(getStartedButtons).toHaveLength(3)

      for (const button of getStartedButtons) {
        await user.click(button)
      }

      expect(mockLogin).toHaveBeenCalledTimes(3)
      for (let i = 1; i <= 3; i += 1) {
        expect(mockLogin).toHaveBeenNthCalledWith(i, {
          mode: 'signup',
          returnTo: '/app/delete-account',
        })
      }
    })

    it('omits returnTo on Get Started clicks when no returnTo is present', async () => {
      const user = userEvent.setup()
      renderLanding('/')

      const getStartedButtons = screen.getAllByRole('button', { name: 'Get Started' })
      expect(getStartedButtons).toHaveLength(3)

      for (const button of getStartedButtons) {
        await user.click(button)
      }

      expect(mockLogin).toHaveBeenCalledTimes(3)
      for (let i = 1; i <= 3; i += 1) {
        expect(mockLogin).toHaveBeenNthCalledWith(i, { mode: 'signup' })
      }
    })
  })
})
