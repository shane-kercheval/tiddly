import { describe, it, expect, vi, beforeEach } from 'vitest'
import { queryClient } from '../queryClient'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runAccountDeletedTeardown, type AccountDeletionClerk } from './accountDeletedTeardown'
import { ACCOUNT_DELETED_PATH } from './accountDeletionSignals'
import { closePage, setPageOwnerForTests } from './pageSession'
import { writeReadingMode } from './readingModeCache'
import { aiConfigRows, storedAIConfig } from '../test/aiConfigStorage'
import { replaceLocation } from './replaceLocation'

vi.mock('./replaceLocation', () => ({ replaceLocation: vi.fn(), reloadPage: vi.fn() }))

const DRAFT = 'tiddly:u:userA:draft:note:new'
const OTHER_DRAFT = 'tiddly:u:userB:draft:note:new'
const AI_A = 'tiddly:u:userA:ai-config'
const AI_B = 'tiddly:u:userB:ai-config'
const STORED_AI = storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-key', model: null } }))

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

    runAccountDeletedTeardown({ targetUserId: 'userA', clerk: clerkAs('userA') })

    expect(replaceLocation).not.toHaveBeenCalled()
    expect(queryClient.getQueryData(['notes'])).toEqual(['A note of userA'])
    expect(localStorage.getItem(DRAFT)).not.toBeNull()
    expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('key-of-userA')
    expect(useSessionExpiryStore.getState().deletionConfirmation).toBeNull()
  })

  it('clears and goes to the confirmation page on an open page', () => {
    localStorage.setItem(OTHER_DRAFT, '{"data":{"title":"Draft of userB"}}')

    runAccountDeletedTeardown({ targetUserId: 'userA', clerk: clerkAs('userA') })

    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith(ACCOUNT_DELETED_PATH)
    expect(queryClient.getQueryData(['notes'])).toBeUndefined()
    expect(localStorage.getItem(DRAFT)).toBeNull()
    expect(localStorage.getItem(OTHER_DRAFT)).toBe('{"data":{"title":"Draft of userB"}}')
    expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
    window.dispatchEvent(new Event('pagehide'))
  })

  it("removes the target's stored AI configuration and leaves another account's, and removes the reading-mode memory", () => {
    localStorage.setItem(AI_A, STORED_AI)
    localStorage.setItem(AI_B, STORED_AI)
    writeReadingMode('item-1', true)
    expect(localStorage.getItem('tiddly:reading-mode')).not.toBeNull()

    runAccountDeletedTeardown({ targetUserId: 'userA', clerk: clerkAs('userA') })

    expect(localStorage.getItem(AI_A)).toBeNull()
    expect(localStorage.getItem(AI_B)).toBe(STORED_AI)
    expect(localStorage.getItem('tiddly:reading-mode')).toBeNull()
    window.dispatchEvent(new Event('pagehide'))
  })

  it("with no target, removes no account's draft or AI configuration, and still removes the reading-mode memory", () => {
    localStorage.setItem(AI_A, STORED_AI)
    localStorage.setItem(OTHER_DRAFT, '{"data":{"title":"Draft of userB"}}')
    writeReadingMode('item-1', true)
    expect(localStorage.getItem('tiddly:reading-mode')).not.toBeNull()

    runAccountDeletedTeardown({ targetUserId: null, clerk: { user: null, addListener: vi.fn(() => () => {}) } })

    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith(ACCOUNT_DELETED_PATH)
    expect(localStorage.getItem(DRAFT)).not.toBeNull()
    expect(localStorage.getItem(OTHER_DRAFT)).not.toBeNull()
    expect(localStorage.getItem(AI_A)).toBe(STORED_AI)
    expect(localStorage.getItem('tiddly:reading-mode')).toBeNull()
    window.dispatchEvent(new Event('pagehide'))
  })

  it("leaves the page owner's AI key in memory and stored when the target is another account", () => {
    localStorage.setItem(AI_A, STORED_AI)
    localStorage.setItem(OTHER_DRAFT, '{"data":{"title":"Draft of userB"}}')
    localStorage.setItem(AI_B, STORED_AI)

    runAccountDeletedTeardown({ targetUserId: 'userB', clerk: { user: null, addListener: vi.fn(() => () => {}) } })

    expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('key-of-userA')
    expect(localStorage.getItem(AI_A)).toBe(STORED_AI)
    expect(localStorage.getItem(OTHER_DRAFT)).toBeNull()
    expect(localStorage.getItem(AI_B)).toBeNull()
    window.dispatchEvent(new Event('pagehide'))
  })

  it('removes the unowned drafts and AI configuration when the target is the claimant, and keeps the marker', () => {
    localStorage.setItem('tiddly:unowned-storage-claimed', 'userA')
    localStorage.setItem('tiddly:draft:note:n-1', '{"data":{},"savedAt":1}')
    localStorage.setItem('ai-config', STORED_AI)

    runAccountDeletedTeardown({ targetUserId: 'userA', clerk: clerkAs('userA') })

    expect(localStorage.getItem('tiddly:draft:note:n-1')).toBeNull()
    expect(localStorage.getItem('ai-config')).toBeNull()
    expect(localStorage.getItem('tiddly:unowned-storage-claimed')).toBe('userA')
    window.dispatchEvent(new Event('pagehide'))
  })
})
