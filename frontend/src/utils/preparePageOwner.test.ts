import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { defaultConfigs, useAIStore } from '../stores/aiStore'
import { aiConfigRows, storedAIConfig } from '../test/aiConfigStorage'
import { CLAIM_MARKER_KEY } from './accountStorage'
import { DEV_USER_ID, closePage, getPageOwnerId, resetPageForTests } from './pageSession'
import { preparePageOwner } from './preparePageOwner'

const MARKER = CLAIM_MARKER_KEY
const OLD_AI = 'ai-config'
const READING_MODE = 'tiddly:reading-mode'

const withKey = (apiKey: string, model: string | null = null): string =>
  storedAIConfig(aiConfigRows({ suggestions: { apiKey, model } }))
const EMPTY_AI = storedAIConfig(aiConfigRows())
const draft = (title: string, savedAt: unknown): string => JSON.stringify({ data: { title }, savedAt })

function aiKeyOf(userId: string): string {
  return `tiddly:u:${userId}:ai-config`
}

function draftKeyOf(userId: string, base: string): string {
  return `tiddly:u:${userId}:draft:${base}`
}

function storedKeyOf(key: string): string | null {
  const raw = localStorage.getItem(key)
  return raw === null ? null : (JSON.parse(raw) as { state: { useCaseConfigs: { suggestions: { apiKey: string | null } } } }).state.useCaseConfigs.suggestions.apiKey
}

function snapshot(): Record<string, string> {
  return Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)!]))
}

/** A new document: no owner and the store's defaults in memory, as a fresh load has. */
function loadPage(userId: string, claimUnowned = true): void {
  resetPageForTests()
  useAIStore.setState({ useCaseConfigs: defaultConfigs() })
  preparePageOwner(userId, claimUnowned)
}

type StorageMethod = 'getItem' | 'setItem'
const restores: (() => void)[] = []

/** Makes one Storage method throw for the keys `matches` selects. */
function failStorage(method: StorageMethod, matches: (key: string) => boolean): void {
  const original = Object.getOwnPropertyDescriptor(Storage.prototype, method)!
  const call = original.value as (this: Storage, ...args: string[]) => unknown
  Object.defineProperty(Storage.prototype, method, {
    configurable: true,
    value(this: Storage, key: string, ...rest: string[]) {
      if (matches(key)) throw new Error('storage failed')
      return call.call(this, key, ...rest)
    },
  })
  restores.push(() => Object.defineProperty(Storage.prototype, method, original))
}

describe('preparing storage when a page records its owner', () => {
  beforeEach(() => {
    localStorage.clear()
    useAIStore.setState({ useCaseConfigs: defaultConfigs() })
  })

  afterEach(() => {
    while (restores.length > 0) restores.pop()!()
  })

  describe('the AI key survives preparation', () => {
    it("loads a key already stored under the account and leaves the stored value as it was", () => {
      localStorage.setItem(aiKeyOf('userA'), withKey('fake-key-1'))

      loadPage('userA')

      expect(getPageOwnerId()).toBe('userA')
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('fake-key-1')
      expect(localStorage.getItem(aiKeyOf('userA'))).toBe(withKey('fake-key-1'))
    })

    it('loads a key the claim has just moved', () => {
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))

      loadPage('userA')

      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('fake-key-1')
      expect(storedKeyOf(aiKeyOf('userA'))).toBe('fake-key-1')
    })

    it('does nothing when the page already has an owner', () => {
      loadPage('userA')
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))

      preparePageOwner('userB', true)

      expect(getPageOwnerId()).toBe('userA')
      expect(localStorage.getItem(OLD_AI)).toBe(withKey('fake-key-1'))
      expect(localStorage.getItem(MARKER)).toBe('userA')
    })

    it('does nothing on a closed page', () => {
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))
      resetPageForTests()
      closePage('set-aside')

      preparePageOwner('userA', true)

      expect(getPageOwnerId()).toBeNull()
      expect(localStorage.getItem(OLD_AI)).toBe(withKey('fake-key-1'))
      expect(localStorage.getItem(MARKER)).toBeNull()
    })
  })

  describe('the claim, first load', () => {
    it("moves the unowned draft and AI configuration to the first account and leaves the reading-mode memory", () => {
      localStorage.setItem('tiddly:draft:note:new', draft('Unowned', 100))
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))
      localStorage.setItem(READING_MODE, '{"item-1":5}')

      loadPage('userA')

      expect(snapshot()).toEqual({
        [MARKER]: 'userA',
        [draftKeyOf('userA', 'note:new')]: draft('Unowned', 100),
        [aiKeyOf('userA')]: withKey('fake-key-1'),
        [READING_MODE]: '{"item-1":5}',
      })
    })

    it('changes nothing when it runs twice', () => {
      localStorage.setItem('tiddly:draft:note:new', draft('Unowned', 100))
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))
      loadPage('userA')
      const afterFirst = snapshot()

      loadPage('userA')

      expect(snapshot()).toEqual(afterFirst)
    })

    it('moves every unowned draft in one load', () => {
      for (const base of ['note:new', 'note:n-1', 'bookmark:b-1', 'prompt:new', 'prompt:p-2']) {
        localStorage.setItem(`tiddly:draft:${base}`, draft(base, 100))
      }

      loadPage('userA')

      expect(Object.keys(localStorage).filter((key) => key.startsWith('tiddly:draft:'))).toEqual([])
      for (const base of ['note:new', 'note:n-1', 'bookmark:b-1', 'prompt:new', 'prompt:p-2']) {
        expect(localStorage.getItem(draftKeyOf('userA', base))).toBe(draft(base, 100))
      }
    })

    it('does not throw on malformed values', () => {
      localStorage.setItem('tiddly:draft:note:new', '{not json')
      localStorage.setItem(OLD_AI, '{not json')

      expect(() => loadPage('userA')).not.toThrow()
      expect(getPageOwnerId()).toBe('userA')
      expect(localStorage.getItem(draftKeyOf('userA', 'note:new'))).toBe('{not json')
      expect(localStorage.getItem(OLD_AI)).toBeNull()
    })
  })

  describe('the claim in dev mode', () => {
    it('moves the unowned entries under dev-user and loads the moved key', () => {
      localStorage.setItem('tiddly:draft:note:new', draft('Unowned', 100))
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))

      loadPage(DEV_USER_ID, true)

      expect(localStorage.getItem(draftKeyOf(DEV_USER_ID, 'note:new'))).toBe(draft('Unowned', 100))
      expect(storedKeyOf(aiKeyOf(DEV_USER_ID))).toBe('fake-key-1')
      expect(localStorage.getItem(MARKER)).toBe(DEV_USER_ID)
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('fake-key-1')
    })

    it('records the owner and moves nothing with the claim turned off', () => {
      localStorage.setItem('tiddly:draft:note:new', draft('Unowned', 100))
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))
      const before = snapshot()

      loadPage(DEV_USER_ID, false)

      expect(getPageOwnerId()).toBe(DEV_USER_ID)
      expect(snapshot()).toEqual(before)
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
    })
  })

  describe('the claim, other accounts', () => {
    it('reads and deletes nothing at the old keys for an account that is not the claimant', () => {
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))
      loadPage('userA')
      const afterClaim = snapshot()

      loadPage('userB')
      expect(snapshot()).toEqual(afterClaim)
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()

      localStorage.setItem('tiddly:draft:note:new', draft('Written later', 200))
      localStorage.setItem(OLD_AI, withKey('fake-key-2'))
      const beforeLater = snapshot()

      loadPage('userB')

      expect(snapshot()).toEqual(beforeLater)
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
    })
  })

  describe('the claim, interrupted', () => {
    it('gives another account nothing, and moves the rest at the claimant\'s next load', () => {
      localStorage.setItem(MARKER, 'userA')
      localStorage.setItem(aiKeyOf('userA'), withKey('fake-key-1'))
      localStorage.setItem('tiddly:draft:note:new', draft('Left behind', 100))
      localStorage.setItem('tiddly:draft:prompt:new', draft('Left behind too', 100))

      loadPage('userB')
      expect(localStorage.getItem('tiddly:draft:note:new')).toBe(draft('Left behind', 100))
      expect(Object.keys(localStorage).some((key) => key.startsWith('tiddly:u:userB:'))).toBe(false)

      loadPage('userA')
      expect(localStorage.getItem(draftKeyOf('userA', 'note:new'))).toBe(draft('Left behind', 100))
      expect(localStorage.getItem(draftKeyOf('userA', 'prompt:new'))).toBe(draft('Left behind too', 100))
      expect(Object.keys(localStorage).filter((key) => key.startsWith('tiddly:draft:'))).toEqual([])
    })
  })

  describe('the claim, storage errors', () => {
    it('claims nothing and still records the owner when reading the marker throws', () => {
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))
      failStorage('getItem', (key) => key === MARKER)

      loadPage('userA')

      expect(getPageOwnerId()).toBe('userA')
      expect(localStorage.getItem(OLD_AI)).toBe(withKey('fake-key-1'))
      expect(localStorage.getItem(aiKeyOf('userA'))).toBeNull()
    })

    it('claims nothing and still records the owner when writing the marker throws', () => {
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))
      failStorage('setItem', (key) => key === MARKER)

      loadPage('userA')

      expect(getPageOwnerId()).toBe('userA')
      expect(localStorage.getItem(MARKER)).toBeNull()
      expect(localStorage.getItem(OLD_AI)).toBe(withKey('fake-key-1'))
    })

    it('leaves an entry whose write throws at its old key, moves the others, and moves it at the next load', () => {
      localStorage.setItem('tiddly:draft:note:new', draft('Blocked', 100))
      localStorage.setItem('tiddly:draft:prompt:new', draft('Moved', 100))
      localStorage.setItem(OLD_AI, withKey('fake-key-1'))
      failStorage('setItem', (key) => key === draftKeyOf('userA', 'note:new'))

      loadPage('userA')

      expect(localStorage.getItem('tiddly:draft:note:new')).toBe(draft('Blocked', 100))
      expect(localStorage.getItem(draftKeyOf('userA', 'prompt:new'))).toBe(draft('Moved', 100))
      expect(storedKeyOf(aiKeyOf('userA'))).toBe('fake-key-1')

      restores.pop()!()
      loadPage('userA')

      expect(localStorage.getItem('tiddly:draft:note:new')).toBeNull()
      expect(localStorage.getItem(draftKeyOf('userA', 'note:new'))).toBe(draft('Blocked', 100))
    })
  })

  describe('adoption of drafts for the claimant', () => {
    it('moves an old draft key written after the claim at the next load', () => {
      loadPage('userA')
      localStorage.setItem('tiddly:draft:note:n-1', draft('Old tab', 300))

      loadPage('userA')

      expect(localStorage.getItem('tiddly:draft:note:n-1')).toBeNull()
      expect(localStorage.getItem(draftKeyOf('userA', 'note:n-1'))).toBe(draft('Old tab', 300))
    })

    it.each([
      { label: 'the later unowned draft', unowned: draft('Unowned', 300), account: draft('Account', 200), kept: 'Unowned' },
      { label: "the account's later draft", unowned: draft('Unowned', 200), account: draft('Account', 300), kept: 'Account' },
      { label: 'a readable unowned draft over an unreadable account draft', unowned: draft('Unowned', 100), account: draft('Account', 'soon'), kept: 'Unowned' },
      { label: 'a readable account draft over an unreadable unowned draft', unowned: draft('Unowned', null), account: draft('Account', 100), kept: 'Account' },
      { label: "the account's draft when neither is readable", unowned: draft('Unowned', 'x'), account: draft('Account', {}), kept: 'Account' },
      { label: "the account's draft over an unowned draft that does not parse", unowned: '{not json', account: draft('Account', 100), kept: 'Account' },
    ])('keeps $label and removes the old key', ({ unowned, account, kept }) => {
      loadPage('userA')
      localStorage.setItem('tiddly:draft:note:n-1', unowned)
      localStorage.setItem(draftKeyOf('userA', 'note:n-1'), account)

      loadPage('userA')

      expect(localStorage.getItem('tiddly:draft:note:n-1')).toBeNull()
      expect(localStorage.getItem(draftKeyOf('userA', 'note:n-1'))).toBe(kept === 'Unowned' ? unowned : account)
    })
  })

  describe('the AI configuration', () => {
    it.each([
      { label: 'a value that does not parse', value: '{not json' },
      { label: 'a value with no state', value: '{"version":0}' },
      { label: 'a top-level useCaseConfigs with no state', value: JSON.stringify({ useCaseConfigs: aiConfigRows({ suggestions: { apiKey: 'fake-key-9', model: null } }) }) },
      { label: 'a null map', value: storedAIConfig(null) },
      { label: 'an array map', value: storedAIConfig([]) },
      { label: 'a map with a null row and nothing else', value: storedAIConfig({ suggestions: null }) },
    ])('removes $label and stores nothing, with and without an account configuration', ({ value }) => {
      localStorage.setItem(OLD_AI, value)
      loadPage('userA')
      expect(localStorage.getItem(OLD_AI)).toBeNull()
      expect(localStorage.getItem(aiKeyOf('userA'))).toBeNull()

      localStorage.setItem(aiKeyOf('userA'), withKey('fake-key-1'))
      localStorage.setItem(OLD_AI, value)
      loadPage('userA')
      expect(localStorage.getItem(OLD_AI)).toBeNull()
      expect(localStorage.getItem(aiKeyOf('userA'))).toBe(withKey('fake-key-1'))
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('fake-key-1')
    })

    it('stores a map with only a suggestions row, which holds a key, with all four rows', () => {
      localStorage.setItem(OLD_AI, storedAIConfig({ suggestions: { apiKey: 'fake-key-1', model: null } }))

      loadPage('userA')

      expect(localStorage.getItem(aiKeyOf('userA'))).toBe(withKey('fake-key-1'))
      expect(useAIStore.getState().useCaseConfigs).toEqual(aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } }))
    })

    it('stores the default for a row that is not an object and a key that is not a string, and drops unknown use cases', () => {
      localStorage.setItem(OLD_AI, storedAIConfig({
        suggestions: { apiKey: 'fake-key-1', model: null },
        transform: 'fake-key-2',
        chat: { apiKey: 7, model: 'openai/gpt-4o' },
        unknown_use_case: { apiKey: 'fake-key-3', model: null },
      }))

      loadPage('userA')

      expect(JSON.parse(localStorage.getItem(aiKeyOf('userA'))!).state.useCaseConfigs).toEqual(aiConfigRows({
        suggestions: { apiKey: 'fake-key-1', model: null },
        chat: { apiKey: null, model: 'openai/gpt-4o' },
      }))
    })

    it("clears the account's keys for a well-formed map that holds only empty or whitespace strings", () => {
      localStorage.setItem(MARKER, 'userA')
      localStorage.setItem(aiKeyOf('userA'), withKey('fake-key-1'))
      localStorage.setItem(OLD_AI, storedAIConfig(aiConfigRows({ suggestions: { apiKey: '  ', model: '' } })))

      loadPage('userA')

      expect(localStorage.getItem(aiKeyOf('userA'))).toBe(EMPTY_AI)
      expect(localStorage.getItem(OLD_AI)).toBeNull()
      expect(useAIStore.getState().useCaseConfigs).toEqual(aiConfigRows())
    })

    it('clears a key that a tab on the old code cleared, and a later value with the old key does not bring it back', () => {
      localStorage.setItem(MARKER, 'userA')
      localStorage.setItem(aiKeyOf('userA'), withKey('fake-key-1'))
      localStorage.setItem(OLD_AI, EMPTY_AI)

      loadPage('userA')

      expect(useAIStore.getState().useCaseConfigs).toEqual(aiConfigRows())
      expect(storedKeyOf(aiKeyOf('userA'))).toBeNull()
      expect(localStorage.getItem(OLD_AI)).toBeNull()

      localStorage.setItem(OLD_AI, withKey('fake-key-1'))
      loadPage('userA')

      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
      expect(storedKeyOf(aiKeyOf('userA'))).toBeNull()
      expect(localStorage.getItem(OLD_AI)).toBeNull()
    })

    it('keeps a key stored through the store after a move that failed', () => {
      localStorage.setItem(OLD_AI, withKey('fake-old'))
      failStorage('setItem', (key) => key === aiKeyOf('userA'))
      loadPage('userA')
      expect(localStorage.getItem(OLD_AI)).toBe(withKey('fake-old'))

      restores.pop()!()
      useAIStore.getState().setApiKey('suggestions', 'fake-new')
      loadPage('userA')

      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('fake-new')
      expect(storedKeyOf(aiKeyOf('userA'))).toBe('fake-new')
      expect(localStorage.getItem(OLD_AI)).toBeNull()
    })

    it("clears the claimant's keys and leaves its drafts after the old code deleted an account in another tab", () => {
      localStorage.setItem(MARKER, 'userA')
      localStorage.setItem(aiKeyOf('userA'), withKey('fake-key-1'))
      localStorage.setItem(draftKeyOf('userA', 'note:new'), draft('Mine', 100))
      localStorage.setItem(OLD_AI, EMPTY_AI)

      expect(() => loadPage('userA')).not.toThrow()

      expect(storedKeyOf(aiKeyOf('userA'))).toBeNull()
      expect(localStorage.getItem(draftKeyOf('userA', 'note:new'))).toBe(draft('Mine', 100))
    })

    it('adopts a later value with a key when the account has no configuration stored', () => {
      loadPage('userA')
      localStorage.setItem(OLD_AI, withKey('fake-key-2'))

      loadPage('userA')

      expect(storedKeyOf(aiKeyOf('userA'))).toBe('fake-key-2')
      expect(localStorage.getItem(OLD_AI)).toBeNull()
    })

    it("removes a later value with a key and keeps the account's configuration, even one with no key", () => {
      localStorage.setItem(MARKER, 'userA')
      localStorage.setItem(aiKeyOf('userA'), storedAIConfig(aiConfigRows({ suggestions: { apiKey: null, model: 'openai/gpt-4o' } })))
      localStorage.setItem(OLD_AI, withKey('fake-key-2'))

      loadPage('userA')

      expect(localStorage.getItem(aiKeyOf('userA'))).toBe(storedAIConfig(aiConfigRows({ suggestions: { apiKey: null, model: 'openai/gpt-4o' } })))
      expect(localStorage.getItem(OLD_AI)).toBeNull()
    })
  })
})
