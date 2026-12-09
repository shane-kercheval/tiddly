import { describe, it, expect, vi, beforeEach } from 'vitest'
import { UNSAFE_createBrowserHistory as createBrowserHistory } from 'react-router-dom'
import { BASE_TITLE } from '../hooks/usePageTitle'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import {
  PAGE_COVER_ATTRIBUTE,
  PAGE_SET_ASIDE_ATTRIBUTE,
  closePage,
  getPageSnapshot,
  setPageOwnerForTests,
  trackSignOut,
} from './pageSession'
import { reloadPage, replaceLocation } from './replaceLocation'
import { runPageExit } from './pageLifecycle'

vi.mock('./replaceLocation', () => ({ replaceLocation: vi.fn(), reloadPage: vi.fn() }))

function pageTransition(type: 'pagehide' | 'pageshow', persisted?: boolean): void {
  const event = new Event(type)
  if (persisted !== undefined) Object.defineProperty(event, 'persisted', { value: persisted })
  window.dispatchEvent(event)
}

function cover(): Element | null {
  return document.querySelector(`[${PAGE_COVER_ATTRIBUTE}]`)
}

function park(label: string): { error: Error; outcome: Promise<unknown> } {
  const error = new Error(label)
  const outcome = useSessionExpiryStore.getState().parkRequest(vi.fn(), error)
  return { error, outcome }
}

describe('a page the browser sets aside', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSessionExpiryStore.setState(useSessionExpiryStore.getInitialState(), true)
  })

  it('closes and covers an owned page when the browser keeps it', () => {
    setPageOwnerForTests('userA')
    document.title = "A's secret note - Tiddly"

    pageTransition('pagehide', true)

    expect(getPageSnapshot().closedReason).toBe('set-aside')
    expect(document.title).toBe(BASE_TITLE)
    expect(document.documentElement.hasAttribute(PAGE_SET_ASIDE_ATTRIBUTE)).toBe(true)
    expect(cover()?.textContent).toContain('Reloading...')
    expect(reloadPage).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'a pagehide that does not keep the page', owner: 'userA', persisted: undefined },
    { label: 'a pagehide that reports persisted false', owner: 'userA', persisted: false },
    { label: 'a kept page with no owner', owner: null, persisted: true },
  ])('does nothing for $label', ({ owner, persisted }) => {
    setPageOwnerForTests(owner)

    pageTransition('pagehide', persisted)

    expect(getPageSnapshot().closedReason).toBeNull()
    expect(document.documentElement.hasAttribute(PAGE_SET_ASIDE_ATTRIBUTE)).toBe(false)
    expect(cover()).toBeNull()
  })

  it('reloads on every pageshow after it was set aside and leaves history.state alone', () => {
    window.history.replaceState({ usr: { returnTo: '/app/content' }, key: 'k3', idx: 3 }, '')
    const state = window.history.state as unknown
    setPageOwnerForTests('userA')
    pageTransition('pagehide', true)

    pageTransition('pageshow', true)
    expect(reloadPage).toHaveBeenCalledTimes(1)
    pageTransition('pageshow', false)
    expect(reloadPage).toHaveBeenCalledTimes(2)
    pageTransition('pageshow', true)
    expect(reloadPage).toHaveBeenCalledTimes(3)

    expect(window.history.state).toEqual(state)
    expect(cover()).not.toBeNull()
  })

  it("reloads from the cover's control", () => {
    setPageOwnerForTests('userA')
    pageTransition('pagehide', true)

    cover()?.querySelector('button')?.click()

    expect(reloadPage).toHaveBeenCalledOnce()
  })

  it.each([
    { reason: 'account-changed' as const, destination: '/app/content' },
    { reason: 'signed-out' as const, destination: '/' },
  ])('leaves again for $destination when a page closed as $reason is restored', ({ reason, destination }) => {
    setPageOwnerForTests('userA')
    closePage(reason)

    pageTransition('pageshow', false)
    expect(replaceLocation).not.toHaveBeenCalled()
    pageTransition('pageshow', true)

    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith(destination)
    expect(reloadPage).not.toHaveBeenCalled()
  })

  it('does nothing on pageshow for an open page', () => {
    setPageOwnerForTests('userA')

    pageTransition('pageshow', true)

    expect(reloadPage).not.toHaveBeenCalled()
    expect(replaceLocation).not.toHaveBeenCalled()
  })

  it('moves back one entry inside the app after a set-aside page reloads', async () => {
    window.history.replaceState(null, '', '/app/content')
    const beforeReload = createBrowserHistory({ window })
    for (let entry = 1; entry <= 7; entry += 1) beforeReload.push(`/app/notes/${entry}`)
    expect((window.history.state as { idx: number }).idx).toBe(7)
    setPageOwnerForTests('userA')
    pageTransition('pagehide', true)
    pageTransition('pageshow', true)
    expect(reloadPage).toHaveBeenCalledOnce()

    // A reload creates the router again on the same window.history.
    const afterReload = createBrowserHistory({ window })
    const deltas: (number | null)[] = []
    afterReload.listen(({ delta }) => { deltas.push(delta) })
    window.history.back()

    await vi.waitFor(() => expect(deltas).toEqual([-1]))
  })
})

describe('the exit from a closed page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSessionExpiryStore.setState(useSessionExpiryStore.getInitialState(), true)
  })

  it('after an account change, rejects parked requests and loads /app/content once, leaving history.state', async () => {
    window.history.replaceState({ usr: { note: { title: "A's note" } }, key: 'k', idx: 2 }, '')
    const state = window.history.state as unknown
    const first = park('first 401')
    const second = park('second 401')
    setPageOwnerForTests('userA')
    closePage('account-changed')

    runPageExit()
    runPageExit()

    await expect(first.outcome).rejects.toBe(first.error)
    await expect(second.outcome).rejects.toBe(second.error)
    expect(useSessionExpiryStore.getState().pending).toHaveLength(0)
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/app/content')
    expect(window.history.state).toEqual(state)
  })

  it.each(['resolves', 'rejects'])('after sign-out, loads / only once sign-out %s', async (outcome) => {
    let settle!: () => void
    trackSignOut(() => new Promise<void>((resolve, reject) => {
      settle = outcome === 'resolves' ? resolve : () => reject(new Error('network'))
    }))
    setPageOwnerForTests('userA')
    closePage('signed-out')

    runPageExit()
    await Promise.resolve()
    expect(replaceLocation).not.toHaveBeenCalled()
    settle()

    await vi.waitFor(() => expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/'))
  })

  it.each(['resolves', 'rejects'])('waits until sign-out %s before a restored page closed by sign-out leaves', async (outcome) => {
    let settle!: () => void
    trackSignOut(() => new Promise<void>((resolve, reject) => {
      settle = outcome === 'resolves' ? resolve : () => reject(new Error('network'))
    }))
    setPageOwnerForTests('userA')
    closePage('signed-out')

    pageTransition('pageshow', true)
    await Promise.resolve()
    expect(replaceLocation).not.toHaveBeenCalled()
    settle()

    await vi.waitFor(() => expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/'))
  })

  it('leaves once per visit when the exit and a restore both wait on the same sign-out', async () => {
    let settle!: () => void
    trackSignOut(() => new Promise<void>((resolve) => { settle = resolve }))
    setPageOwnerForTests('userA')
    closePage('signed-out')
    runPageExit()
    pageTransition('pagehide', true)
    pageTransition('pageshow', true)

    settle()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/')

    pageTransition('pagehide', true)
    pageTransition('pageshow', true)
    expect(replaceLocation).toHaveBeenCalledTimes(2)
  })

  it('on a set-aside page, rejects parked requests and does not navigate', async () => {
    const held = park('401')
    setPageOwnerForTests('userA')
    closePage('set-aside')

    runPageExit()

    await expect(held.outcome).rejects.toBe(held.error)
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(reloadPage).not.toHaveBeenCalled()
  })

  it('does not throw when the browser refuses the replacement', () => {
    vi.mocked(replaceLocation).mockImplementationOnce(() => { throw new Error('Navigation blocked') })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    setPageOwnerForTests('userA')
    closePage('account-changed')

    expect(() => runPageExit()).not.toThrow()
    vi.mocked(console.warn).mockRestore()
  })
})
