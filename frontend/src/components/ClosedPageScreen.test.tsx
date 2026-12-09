import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { ClosedPageScreen } from './ClosedPageScreen'
import { closePage, setPageOwnerForTests, trackSignOut } from '../utils/pageSession'
import { replaceLocation } from '../utils/replaceLocation'

vi.mock('../utils/replaceLocation', () => ({ replaceLocation: vi.fn(), reloadPage: vi.fn() }))

const UNCONFIRMED = 'Sign-out is taking longer than expected and has not been confirmed. '
  + 'You may still be signed in on this browser.'

function pendingSignOut(): { resolves: () => void; rejects: () => void } {
  let resolves!: () => void
  let rejects!: () => void
  trackSignOut(() => new Promise<void>((resolve, reject) => {
    resolves = resolve
    rejects = () => reject(new Error('network'))
  }))
  return { resolves, rejects }
}

function renderSignOutScreen(): void {
  closePage('signed-out')
  render(<ClosedPageScreen reason="signed-out" />)
}

describe('the sign-out screen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    setPageOwnerForTests('userA')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('offers no way to leave while sign-out is pending', () => {
    pendingSignOut()
    renderSignOutScreen()

    expect(screen.getByText('Signing out...')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByText(UNCONFIRMED)).toBeNull()
  })

  it.each(['resolves', 'rejects'] as const)('links to the home page once sign-out %s', async (outcome) => {
    const signOut = pendingSignOut()
    renderSignOutScreen()

    await act(async () => { signOut[outcome]() })

    expect(screen.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/')
    expect(screen.queryByText(UNCONFIRMED)).toBeNull()
  })

  it('says sign-out is unconfirmed and offers "Leave anyway" when it is still pending after 10 seconds', () => {
    pendingSignOut()
    renderSignOutScreen()

    act(() => { vi.advanceTimersByTime(9_999) })
    expect(screen.queryByRole('link')).toBeNull()
    act(() => { vi.advanceTimersByTime(1) })

    expect(screen.getByText('Signing out...')).toBeInTheDocument()
    expect(screen.getByText(UNCONFIRMED)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Leave anyway' })).toHaveAttribute('href', '/')
    expect(screen.queryByRole('link', { name: 'Go to the home page' })).toBeNull()
    expect(replaceLocation).not.toHaveBeenCalled()
  })

  it('replaces the warning with the home page link when sign-out settles after the timeout', async () => {
    const signOut = pendingSignOut()
    renderSignOutScreen()
    act(() => { vi.advanceTimersByTime(10_000) })

    await act(async () => { signOut.resolves() })

    expect(screen.queryByText(UNCONFIRMED)).toBeNull()
    expect(screen.queryByRole('link', { name: 'Leave anyway' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/')
  })
})
