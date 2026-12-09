import { describe, it, expect, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { BASE_TITLE } from '../hooks/usePageTitle'
import {
  PAGE_COVER_ATTRIBUTE,
  PAGE_SET_ASIDE_ATTRIBUTE,
  closePage,
  coverSetAsidePage,
  getPageOwnerId,
  getPageSnapshot,
  isPageClosed,
  onPageClose,
  recordPageOwner,
  setPageOwnerEmail,
  signOutSettled,
  startPageExit,
  trackSignOut,
  usePageClosedReason,
  usePageOwner,
} from './pageSession'

function expectFreshPage(): void {
  expect(getPageSnapshot()).toEqual({ ownerId: null, ownerEmail: null, closedReason: null })
  expect(document.documentElement.hasAttribute(PAGE_SET_ASIDE_ATTRIBUTE)).toBe(false)
  expect(document.querySelector(`[${PAGE_COVER_ATTRIBUTE}]`)).toBeNull()
}

describe('page session', () => {
  it('keeps the first account that signs in as the owner', () => {
    recordPageOwner('userA')
    recordPageOwner('userB')
    expect(getPageOwnerId()).toBe('userA')
  })

  it('updates the owner email without changing the owner', () => {
    recordPageOwner('userA')
    setPageOwnerEmail('ada@example.com')
    expect(getPageSnapshot()).toMatchObject({ ownerId: 'userA', ownerEmail: 'ada@example.com' })
  })

  it('records no owner on a closed page', () => {
    closePage('signed-out')
    recordPageOwner('userB')
    expect(getPageOwnerId()).toBeNull()
  })

  it('closes once, keeps the first reason, and resets the title', () => {
    document.title = 'Secret note - Tiddly'
    recordPageOwner('userA')
    closePage('account-changed')
    closePage('signed-out')
    expect(isPageClosed()).toBe(true)
    expect(getPageSnapshot().closedReason).toBe('account-changed')
    expect(document.title).toBe(BASE_TITLE)
  })

  it('calls close listeners synchronously and only once', () => {
    const order: string[] = []
    onPageClose(() => order.push('listener'))
    closePage('signed-out')
    order.push('after close')
    closePage('signed-out')
    expect(order).toEqual(['listener', 'after close'])
  })

  it('keeps calling close listeners when one throws', () => {
    const later = vi.fn()
    onPageClose(() => { throw new Error('storage full') })
    onPageClose(later)
    expect(() => closePage('set-aside')).not.toThrow()
    expect(later).toHaveBeenCalledOnce()
  })

  it('does not call a close listener after it unsubscribes', () => {
    const listener = vi.fn()
    const unsubscribe = onPageClose(listener)
    unsubscribe()
    closePage('signed-out')
    expect(listener).not.toHaveBeenCalled()
  })

  it('starts the exit once per document', () => {
    expect(startPageExit()).toBe(true)
    expect(startPageExit()).toBe(false)
  })

  it('settles the sign-out wait when sign-out resolves, rejects, or throws', async () => {
    trackSignOut(() => Promise.reject(new Error('network')))
    await expect(signOutSettled()).resolves.toBeUndefined()
  })

  it('settles the sign-out wait when the sign-out call throws synchronously', async () => {
    trackSignOut(() => { throw new Error('not loaded') })
    await expect(signOutSettled()).resolves.toBeUndefined()
  })

  it('waits for a pending sign-out', async () => {
    let finish!: () => void
    trackSignOut(() => new Promise<void>((resolve) => { finish = resolve }))
    let settled = false
    void signOutSettled().then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    finish()
    await vi.waitFor(() => expect(settled).toBe(true))
  })

  it('reports the owner and the closed reason to React with no provider', () => {
    const { result } = renderHook(() => ({ owner: usePageOwner(), closed: usePageClosedReason() }))
    expect(result.current).toEqual({ owner: { userId: null, email: null }, closed: null })

    act(() => {
      recordPageOwner('userA')
      setPageOwnerEmail('ada@example.com')
    })
    expect(result.current.owner).toEqual({ userId: 'userA', email: 'ada@example.com' })

    act(() => closePage('signed-out'))
    expect(result.current.closed).toBe('signed-out')
  })

  it('covers a set-aside page with one static element whose control runs the reload', () => {
    const reload = vi.fn()
    coverSetAsidePage(reload)
    coverSetAsidePage(reload)
    expect(document.documentElement.hasAttribute(PAGE_SET_ASIDE_ATTRIBUTE)).toBe(true)
    const covers = document.querySelectorAll(`[${PAGE_COVER_ATTRIBUTE}]`)
    expect(covers).toHaveLength(1)
    expect(covers[0]?.parentElement).toBe(document.body)
    expect(covers[0]?.textContent).toContain('Reloading...')
    covers[0]?.querySelector('button')?.click()
    expect(reload).toHaveBeenCalledOnce()
  })

  describe('the reset that runs before every test', () => {
    it('leaves a set-aside page behind', () => {
      recordPageOwner('userA')
      closePage('set-aside')
      coverSetAsidePage(() => {})
      expect(isPageClosed()).toBe(true)
    })

    it('starts the next test on a fresh page, which then signs out', () => {
      expectFreshPage()
      expect(startPageExit()).toBe(true)
      recordPageOwner('userA')
      closePage('signed-out')
    })

    it('starts the test after that on a fresh page too', () => {
      expectFreshPage()
      expect(startPageExit()).toBe(true)
    })
  })
})
