import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { PublicHeader } from '../PublicHeader'

vi.mock('../../config', () => ({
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
  isAuthenticated: true,
  isLoading: false,
  error: null,
  userId: 'test-user-id',
  userEmail: 'test-user@example.com',
}
vi.mock('../../hooks/useAuthStatus', () => ({ useAuthStatus: () => mockAuthStatus }))

const mockLogin = vi.fn()
vi.mock('../../hooks/useAuthActions', () => ({
  useAuthActions: () => ({ login: mockLogin, logout: vi.fn() }),
}))

describe('PublicHeader', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthStatus = {
      isAuthenticated: true,
      isLoading: false,
      error: null,
      userId: 'test-user-id',
      userEmail: 'test-user@example.com',
    }
  })
  it('should render logo with icon and Tiddly text', () => {
    render(
      <MemoryRouter>
        <PublicHeader />
      </MemoryRouter>
    )

    const homeLink = screen.getByLabelText('Home')
    expect(homeLink).toHaveAttribute('href', '/')
    expect(screen.getByText('Tiddly')).toBeInTheDocument()
  })

  it('should render Docs link', () => {
    render(
      <MemoryRouter>
        <PublicHeader />
      </MemoryRouter>
    )

    const docsLink = screen.getByRole('link', { name: 'Docs' })
    expect(docsLink).toHaveAttribute('href', '/docs')
  })

  it('should render Pricing link', () => {
    render(
      <MemoryRouter>
        <PublicHeader />
      </MemoryRouter>
    )

    const pricingLink = screen.getByRole('link', { name: 'Pricing' })
    expect(pricingLink).toHaveAttribute('href', '/pricing')
  })

  it('should render Product dropdown with items on click', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <PublicHeader />
      </MemoryRouter>
    )

    const productButton = screen.getByRole('button', { name: /Product/i })
    expect(productButton).toBeInTheDocument()

    // Dropdown not visible initially
    expect(screen.queryByRole('link', { name: 'Features' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Changelog' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Roadmap' })).not.toBeInTheDocument()

    // Click to open
    await user.click(productButton)

    expect(screen.getByRole('link', { name: 'Features' })).toHaveAttribute('href', '/features')
    expect(screen.getByRole('link', { name: 'Changelog' })).toHaveAttribute('href', '/changelog')
    expect(screen.getByRole('link', { name: 'Roadmap' })).toHaveAttribute('href', '/roadmap')
  })

  it('should close Product dropdown when clicking outside', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <PublicHeader />
      </MemoryRouter>
    )

    // Open dropdown
    await user.click(screen.getByRole('button', { name: /Product/i }))
    expect(screen.getByRole('link', { name: 'Features' })).toBeInTheDocument()

    // Click outside
    await user.click(document.body)
    expect(screen.queryByRole('link', { name: 'Features' })).not.toBeInTheDocument()
  })

  it('should show Open App when authenticated', () => {
    render(
      <MemoryRouter>
        <PublicHeader />
      </MemoryRouter>
    )

    expect(screen.getByRole('link', { name: 'Open App' })).toHaveAttribute('href', '/app/content')
    expect(screen.queryByText('Log In')).not.toBeInTheDocument()
    expect(screen.queryByText('Sign Up')).not.toBeInTheDocument()
  })

  it('should hide login/signup buttons when authenticated', () => {
    render(
      <MemoryRouter>
        <PublicHeader />
      </MemoryRouter>
    )

    expect(screen.getByRole('link', { name: 'Open App' })).toBeInTheDocument()
    expect(screen.queryByText('Log In')).not.toBeInTheDocument()
    expect(screen.queryByText('Sign Up')).not.toBeInTheDocument()
  })

  describe('unauthenticated auth buttons', () => {
    beforeEach(() => {
      mockAuthStatus = {
        isAuthenticated: false,
        isLoading: false,
        error: null,
        userId: null,
        userEmail: null,
      }
    })

    it('passes a safe returnTo through Log In and Sign Up buttons', async () => {
      const user = userEvent.setup()
      render(
        <MemoryRouter initialEntries={['/?returnTo=%2Fapp%2Fsettings%2Ftokens%3Fx%3D1%23y']}>
          <PublicHeader />
        </MemoryRouter>,
      )

      await user.click(screen.getByRole('button', { name: 'Log In' }))
      expect(mockLogin).toHaveBeenCalledWith({
        mode: 'login',
        returnTo: '/app/settings/tokens?x=1#y',
      })

      await user.click(screen.getByRole('button', { name: 'Sign Up' }))
      expect(mockLogin).toHaveBeenCalledWith({
        mode: 'signup',
        returnTo: '/app/settings/tokens?x=1#y',
      })
    })

    it('omits returnTo when absent or unsafe', async () => {
      const user = userEvent.setup()
      const { unmount } = render(
        <MemoryRouter initialEntries={['/']}>
          <PublicHeader />
        </MemoryRouter>,
      )

      await user.click(screen.getByRole('button', { name: 'Log In' }))
      await user.click(screen.getByRole('button', { name: 'Sign Up' }))
      expect(mockLogin).toHaveBeenNthCalledWith(1, { mode: 'login' })
      expect(mockLogin).toHaveBeenNthCalledWith(2, { mode: 'signup' })

      unmount()
      mockLogin.mockClear()

      render(
        <MemoryRouter initialEntries={['/?returnTo=https%3A%2F%2Fevil.example.com']}>
          <PublicHeader />
        </MemoryRouter>,
      )

      await user.click(screen.getByRole('button', { name: 'Log In' }))
      await user.click(screen.getByRole('button', { name: 'Sign Up' }))
      expect(mockLogin).toHaveBeenNthCalledWith(1, { mode: 'login' })
      expect(mockLogin).toHaveBeenNthCalledWith(2, { mode: 'signup' })
    })
  })
})
