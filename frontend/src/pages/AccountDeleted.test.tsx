import { describe, it, expect, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AccountDeleted } from './AccountDeleted'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'

describe('AccountDeleted', () => {
  afterEach(() => {
    useSessionExpiryStore.setState({ deletionConfirmation: null, deletionPending: false, deletingUserId: null })
  })

  it("does not clear another attempt's terminal state on mount", () => {
    const confirmation = { userId: 'userA', leaving: true }
    useSessionExpiryStore.setState({ deletionConfirmation: confirmation })

    render(
      <MemoryRouter>
        <AccountDeleted />
      </MemoryRouter>,
    )

    expect(useSessionExpiryStore.getState().deletionConfirmation).toBe(confirmation)
  })

  it('sets the confirmation title and focuses its heading', () => {
    render(<MemoryRouter><AccountDeleted /></MemoryRouter>)
    expect(document.title).toBe('Account deleted - Tiddly')
    expect(screen.getByRole('heading', { name: 'Account deleted' })).toHaveFocus()
  })

  it('leaves any unrelated deletion hold for its owner to release', () => {
    useSessionExpiryStore.setState({ deletionPending: true, deletingUserId: 'userA' })
    render(<MemoryRouter><AccountDeleted /></MemoryRouter>)
    expect(useSessionExpiryStore.getState()).toMatchObject({
      deletionPending: true, deletingUserId: 'userA',
    })
  })

  it('renders the confirmation inside a main landmark', () => {
    render(<MemoryRouter><AccountDeleted /></MemoryRouter>)

    expect(screen.getByRole('main')).toContainElement(screen.getByRole('heading', { name: 'Account deleted' }))
  })

  it('renders a terminal message, Apple instructions and a homepage link, without a re-auth path', () => {
    render(
      <MemoryRouter>
        <AccountDeleted />
      </MemoryRouter>,
    )

    // getByRole/getByText throw if absent, so these assert existence.
    screen.getByRole('heading', { name: /account deleted/i })
    screen.getByText(/your tiddly account has been deleted/i)
    expect(screen.getByText(
      'If you use the Tiddly iOS app, return to it and tap Clear this phone and sign out.',
    )).toBeInTheDocument()

    expect(screen.getByRole('link', { name: 'Apple Support instructions' }))
      .toHaveAttribute('href', 'https://support.apple.com/en-us/102571')
    const home = screen.getByRole('link', { name: /return to homepage/i })
    expect(home.getAttribute('href')).toBe('/')

    // A terminal deleted screen must offer no sign-in / create-account path.
    expect(screen.queryByRole('link', { name: /sign in|log in|create|sign up/i })).toBeNull()
  })
})
