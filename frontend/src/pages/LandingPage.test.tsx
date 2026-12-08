import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { LandingPage } from './LandingPage'
import {
  clearAutoOpenedReturnTo,
  getAutoOpenedReturnTo,
  markAutoOpenedReturnTo,
} from '../utils/returnTo'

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

function renderLanding(entry: string): ReturnType<typeof render> {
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

describe('LandingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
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
      renderLanding('/?returnTo=%2Fapp%2Fsettings%2Ftokens%3Fx%3D1%23y')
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

  describe('P10 auto-open sign-in modal', () => {
    it('opens sign-in automatically once when signed out with a safe returnTo', () => {
      const { rerender } = renderLanding('/?returnTo=%2Fapp%2Fdelete-account')
      expect(mockLogin).toHaveBeenCalledTimes(1)
      expect(mockLogin).toHaveBeenCalledWith({
        mode: 'login',
        returnTo: '/app/delete-account',
      })
      expect(getAutoOpenedReturnTo()).toBe('/app/delete-account')

      // Re-rendering (e.g. after dismissing the modal) does not re-open it.
      rerender(
        <MemoryRouter initialEntries={['/?returnTo=%2Fapp%2Fdelete-account']}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/app" element={<LocationProbe />} />
            <Route path="/app/*" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>,
      )
      expect(mockLogin).toHaveBeenCalledTimes(1)
    })

    it('opens sign-in automatically for exact /app', () => {
      renderLanding('/?returnTo=%2Fapp')
      expect(mockLogin).toHaveBeenCalledTimes(1)
      expect(mockLogin).toHaveBeenCalledWith({ mode: 'login', returnTo: '/app' })
    })

    it('does not auto-open when returnTo is absent or unsafe', () => {
      const { unmount } = renderLanding('/')
      expect(mockLogin).not.toHaveBeenCalled()
      unmount()

      renderLanding('/?returnTo=https%3A%2F%2Fevil.example.com')
      expect(mockLogin).not.toHaveBeenCalled()
    })

    it('does not auto-open while auth is loading or when Clerk reports an error', () => {
      mockAuthStatus = { ...mockAuthStatus, isLoading: true }
      const { unmount } = renderLanding('/?returnTo=%2Fapp%2Fdelete-account')
      expect(mockLogin).not.toHaveBeenCalled()
      unmount()

      mockAuthStatus = {
        ...mockAuthStatus,
        isLoading: false,
        error: new Error('Authentication service failed to load. Please try again.'),
      }
      renderLanding('/?returnTo=%2Fapp%2Fdelete-account')
      expect(mockLogin).not.toHaveBeenCalled()
    })

    it('skips auto-open when sessionStorage already recorded the same returnTo (OAuth return / Back)', () => {
      markAutoOpenedReturnTo('/app/delete-account')
      renderLanding('/?returnTo=%2Fapp%2Fdelete-account')
      expect(mockLogin).not.toHaveBeenCalled()
    })

    it('auto-opens for a different returnTo in the same tab, and for the same target after clearing', () => {
      markAutoOpenedReturnTo('/app/delete-account')
      const { unmount } = renderLanding('/?returnTo=%2Fapp%2Fsettings%2Ftokens')
      expect(mockLogin).toHaveBeenCalledTimes(1)
      expect(mockLogin).toHaveBeenCalledWith({
        mode: 'login',
        returnTo: '/app/settings/tokens',
      })
      unmount()

      mockLogin.mockClear()
      clearAutoOpenedReturnTo()
      renderLanding('/?returnTo=%2Fapp%2Fsettings%2Ftokens')
      expect(mockLogin).toHaveBeenCalledTimes(1)
      expect(mockLogin).toHaveBeenCalledWith({
        mode: 'login',
        returnTo: '/app/settings/tokens',
      })
    })

    it('falls back to the in-memory ref when sessionStorage throws', () => {
      const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('storage blocked')
      })
      const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('storage blocked')
      })
      try {
        const { rerender } = renderLanding('/?returnTo=%2Fapp%2Fdelete-account')
        expect(mockLogin).toHaveBeenCalledTimes(1)

        rerender(
          <MemoryRouter initialEntries={['/?returnTo=%2Fapp%2Fdelete-account']}>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/app" element={<LocationProbe />} />
              <Route path="/app/*" element={<LocationProbe />} />
            </Routes>
          </MemoryRouter>,
        )
        expect(mockLogin).toHaveBeenCalledTimes(1)
      } finally {
        getSpy.mockRestore()
        setSpy.mockRestore()
      }
    })
  })

  describe('Get Started buttons', () => {
    it('passes a safe returnTo from all three Get Started buttons', async () => {
      const user = userEvent.setup()
      // Pre-mark auto-open so mockLogin records only the button clicks.
      markAutoOpenedReturnTo('/app/delete-account')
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
