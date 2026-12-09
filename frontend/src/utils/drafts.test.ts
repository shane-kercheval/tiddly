import { describe, it, expect, beforeEach, vi } from 'vitest'
import { draftKey } from './drafts'
import { removeAccountEntries } from './accountStorage'
import { setPageOwnerForTests } from './pageSession'

describe('drafts', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it("draftKey builds the page owner's typed keys", () => {
    setPageOwnerForTests('userA')
    expect(draftKey('note', 'abc')).toBe('tiddly:u:userA:draft:note:abc')
    expect(draftKey('bookmark', 'new')).toBe('tiddly:u:userA:draft:bookmark:new')
    expect(draftKey('prompt', 'id-1')).toBe('tiddly:u:userA:draft:prompt:id-1')
  })

  it('draftKey gives no key on a page with no owner', () => {
    expect(draftKey('note', 'abc')).toBeNull()
  })

  it("removing an account's entries removes only its drafts, leaving other state intact", () => {
    setPageOwnerForTests('userA')
    localStorage.setItem(draftKey('note', '1')!, 'a')
    localStorage.setItem(draftKey('bookmark', 'new')!, 'b')
    localStorage.setItem('tiddly:u:userB:draft:note:1', 'other account')
    localStorage.setItem('unrelated:key', 'keep')
    localStorage.setItem('tiddly:other', 'keep2') // tiddly-namespaced but not a draft

    removeAccountEntries('userA')

    expect(localStorage.getItem(draftKey('note', '1')!)).toBeNull()
    expect(localStorage.getItem(draftKey('bookmark', 'new')!)).toBeNull()
    expect(localStorage.getItem('tiddly:u:userB:draft:note:1')).toBe('other account')
    expect(localStorage.getItem('unrelated:key')).toBe('keep')
    expect(localStorage.getItem('tiddly:other')).toBe('keep2')
  })

  it("removing an account's entries is best-effort: a storage error does not throw", () => {
    setPageOwnerForTests('userA')
    localStorage.setItem(draftKey('note', '1')!, 'a')
    const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage unavailable')
    })

    expect(() => removeAccountEntries('userA')).not.toThrow()

    spy.mockRestore()
  })
})
