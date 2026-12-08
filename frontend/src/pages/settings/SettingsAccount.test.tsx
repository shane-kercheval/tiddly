import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsAccount } from './SettingsAccount'

let mockIsDevMode: boolean
vi.mock('../../config', () => ({
  get isDevMode() { return mockIsDevMode },
}))
vi.mock('@clerk/clerk-react', () => ({
  UserProfile: () => <div>Clerk profile</div>,
}))

describe('SettingsAccount', () => {
  beforeEach(() => {
    mockIsDevMode = false
  })

  it('links to the deletion page before the Clerk profile', () => {
    render(<MemoryRouter><SettingsAccount /></MemoryRouter>)
    const link = screen.getByRole('link', { name: 'Delete account' })
    expect(link).toHaveAttribute('href', '/app/delete-account')
    expect(link.compareDocumentPosition(screen.getByText('Clerk profile')))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('explains why there is no account to manage in dev mode', () => {
    mockIsDevMode = true
    render(<MemoryRouter><SettingsAccount /></MemoryRouter>)
    expect(screen.getByText(/there is no account to manage/)).toBeInTheDocument()
    expect(screen.queryByText('Clerk profile')).not.toBeInTheDocument()
  })
})
