import { describe, it, expect, vi, beforeEach } from 'vitest'
import { queryClient } from '../queryClient'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runAccountDeletedTeardown, type AccountDeletionClerk } from './accountDeletedTeardown'
import { ACCOUNT_DELETED_PATH } from './accountDeletionSignals'
import { draftKey } from './drafts'
import { closePage, setPageOwnerForTests } from './pageSession'
import { replaceLocation } from './replaceLocation'

vi.mock('./replaceLocation', () => ({ replaceLocation: vi.fn(), reloadPage: vi.fn() }))

const DRAFT = draftKey('note', 'new')

function clerkAs(userId: string): AccountDeletionClerk {
  return { user: { id: userId }, addListener: vi.fn(() => () => {}) }
}

describe('runAccountDeletedTeardown and the page state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSessionExpiryStore.setState(useSessionExpiryStore.getInitialState(), true)
    queryClient.clear()
    queryClient.setQueryData(['notes'], ['A note of userA'])
    localStorage.clear()
    localStorage.setItem(DRAFT, '{"data":{"title":"Draft of userA"}}')
    useAIStore.getState().setApiKey('suggestions', 'key-of-userA')
    setPageOwnerForTests('userA')
  })

  it('clears nothing and does not navigate on a closed page', () => {
    closePage('signed-out')

    const tornDown = runAccountDeletedTeardown({ targetUserId: 'userA', clerk: clerkAs('userA') })

    expect(tornDown).toBe(false)
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(queryClient.getQueryData(['notes'])).toEqual(['A note of userA'])
    expect(localStorage.getItem(DRAFT)).not.toBeNull()
    expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('key-of-userA')
    expect(useSessionExpiryStore.getState().deletionConfirmation).toBeNull()
  })

  it('clears and goes to the confirmation page on an open page', () => {
    const tornDown = runAccountDeletedTeardown({ targetUserId: 'userA', clerk: clerkAs('userA') })

    expect(tornDown).toBe(true)
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith(ACCOUNT_DELETED_PATH)
    expect(queryClient.getQueryData(['notes'])).toBeUndefined()
    expect(localStorage.getItem(DRAFT)).toBeNull()
    expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
    window.dispatchEvent(new Event('pagehide'))
  })
})
