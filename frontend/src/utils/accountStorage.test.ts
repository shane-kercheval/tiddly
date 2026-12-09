import { describe, it, expect, beforeEach } from 'vitest'
import { setPageOwnerForTests } from './pageSession'
import {
  CLAIM_MARKER_KEY,
  UNOWNED_AI_CONFIG_KEY,
  accountKey,
  accountKeyFor,
  readAccountEntry,
  removeAccountEntries,
  removeAccountEntry,
  writeAccountEntry,
} from './accountStorage'

const SHARED_PREFERENCES = ['ui-preferences', 'sidebar-storage', 'content-type-filter', 'tiddly:reading-mode']

function storedKeys(): string[] {
  return Object.keys(localStorage).sort()
}

describe('account storage', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it("builds the page owner's key from a base name", () => {
    setPageOwnerForTests('userA')
    expect(accountKey('draft:note:new')).toBe('tiddly:u:userA:draft:note:new')
    expect(accountKeyFor('userB', 'ai-config')).toBe('tiddly:u:userB:ai-config')
  })

  it('has no key, reads nothing, and writes nothing on a page with no owner', () => {
    localStorage.setItem('tiddly:u:userA:draft:note:new', 'A')

    expect(accountKey('draft:note:new')).toBeNull()
    expect(readAccountEntry('draft:note:new')).toBeNull()
    writeAccountEntry('draft:note:new', 'written')
    removeAccountEntry('draft:note:new')

    expect(storedKeys()).toEqual(['tiddly:u:userA:draft:note:new'])
    expect(localStorage.getItem('tiddly:u:userA:draft:note:new')).toBe('A')
  })

  it("reads, writes, and removes only the page owner's entry", () => {
    setPageOwnerForTests('userA')
    localStorage.setItem('tiddly:u:userB:draft:note:new', 'B')

    writeAccountEntry('draft:note:new', 'A')
    expect(readAccountEntry('draft:note:new')).toBe('A')
    removeAccountEntry('draft:note:new')

    expect(storedKeys()).toEqual(['tiddly:u:userB:draft:note:new'])
  })

  it("removes every entry of one account and leaves another account's entries and the shared preferences", () => {
    for (const key of SHARED_PREFERENCES) localStorage.setItem(key, 'shared')
    for (const user of ['userA', 'userA2', 'userB']) {
      localStorage.setItem(`tiddly:u:${user}:draft:note:new`, user)
      localStorage.setItem(`tiddly:u:${user}:draft:prompt:p-1`, user)
      localStorage.setItem(`tiddly:u:${user}:ai-config`, user)
    }

    removeAccountEntries('userA')

    expect(storedKeys()).toEqual([
      ...SHARED_PREFERENCES,
      'tiddly:u:userA2:ai-config',
      'tiddly:u:userA2:draft:note:new',
      'tiddly:u:userA2:draft:prompt:p-1',
      'tiddly:u:userB:ai-config',
      'tiddly:u:userB:draft:note:new',
      'tiddly:u:userB:draft:prompt:p-1',
    ].sort())
  })

  it('removes the unowned drafts and AI configuration with the claimant, and keeps the marker', () => {
    localStorage.setItem(CLAIM_MARKER_KEY, 'userA')
    localStorage.setItem('tiddly:draft:note:new', 'unowned')
    localStorage.setItem('tiddly:draft:bookmark:b-1', 'unowned')
    localStorage.setItem(UNOWNED_AI_CONFIG_KEY, 'unowned')
    localStorage.setItem('tiddly:reading-mode', 'shared')
    localStorage.setItem('tiddly:u:userA:draft:note:new', 'A')

    removeAccountEntries('userA')

    expect(storedKeys()).toEqual([CLAIM_MARKER_KEY, 'tiddly:reading-mode'].sort())
    expect(localStorage.getItem(CLAIM_MARKER_KEY)).toBe('userA')
  })

  it('leaves the unowned entries when the account is not the claimant', () => {
    localStorage.setItem(CLAIM_MARKER_KEY, 'userB')
    localStorage.setItem('tiddly:draft:note:new', 'unowned')
    localStorage.setItem(UNOWNED_AI_CONFIG_KEY, 'unowned')
    localStorage.setItem('tiddly:u:userA:draft:note:new', 'A')

    removeAccountEntries('userA')

    expect(storedKeys()).toEqual([UNOWNED_AI_CONFIG_KEY, CLAIM_MARKER_KEY, 'tiddly:draft:note:new'].sort())
  })

  it("removes the account's other entries when one of them cannot be removed", () => {
    localStorage.setItem('tiddly:u:userA:draft:note:1', 'a1')
    localStorage.setItem('tiddly:u:userA:draft:note:2', 'a2')
    localStorage.setItem('tiddly:u:userA:ai-config', 'ai')
    const original = Object.getOwnPropertyDescriptor(Storage.prototype, 'removeItem')!
    const removeItem = original.value as (this: Storage, key: string) => void
    Object.defineProperty(Storage.prototype, 'removeItem', {
      configurable: true,
      value(this: Storage, key: string): void {
        if (key === 'tiddly:u:userA:draft:note:1') throw new Error('blocked')
        removeItem.call(this, key)
      },
    })
    try {
      removeAccountEntries('userA')
    } finally {
      Object.defineProperty(Storage.prototype, 'removeItem', original)
    }

    expect(storedKeys()).toEqual(['tiddly:u:userA:draft:note:1'])
  })

  it('never throws when storage does', () => {
    const original = Object.getOwnPropertyDescriptor(Storage.prototype, 'removeItem')!
    Object.defineProperty(Storage.prototype, 'removeItem', {
      configurable: true,
      value: () => { throw new Error('blocked') },
    })
    try {
      localStorage.setItem('tiddly:u:userA:draft:note:new', 'A')
      expect(() => removeAccountEntries('userA')).not.toThrow()
      setPageOwnerForTests('userA')
      expect(() => removeAccountEntry('draft:note:new')).not.toThrow()
    } finally {
      Object.defineProperty(Storage.prototype, 'removeItem', original)
    }
  })

  it('reads and writes nothing, without throwing, when storage throws', () => {
    setPageOwnerForTests('userA')
    const getItem = Object.getOwnPropertyDescriptor(Storage.prototype, 'getItem')!
    const setItem = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')!
    const fail = { configurable: true, value: (): never => { throw new Error('blocked') } }
    Object.defineProperty(Storage.prototype, 'getItem', fail)
    Object.defineProperty(Storage.prototype, 'setItem', fail)
    try {
      expect(readAccountEntry('ai-config')).toBeNull()
      expect(() => writeAccountEntry('ai-config', 'value')).not.toThrow()
    } finally {
      Object.defineProperty(Storage.prototype, 'getItem', getItem)
      Object.defineProperty(Storage.prototype, 'setItem', setItem)
    }
  })
})
