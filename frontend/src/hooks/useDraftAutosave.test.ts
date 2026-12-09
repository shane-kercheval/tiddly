/**
 * Tests for the draft-autosave hook (plan M3 step 8): periodic snapshots
 * while dirty, cleared on save, restore prompt on remount, and the
 * mount-with-lingering-draft case that must NOT self-destruct.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, render } from '@testing-library/react'
import { createElement, useLayoutEffect, type ReactNode } from 'react'
import { closePage, setPageOwnerForTests, type PageCloseReason } from '../utils/pageSession'
import { useDraftAutosave, type SavedDraft } from './useDraftAutosave'

interface FormState {
  title: string
  content: string
}

const KEY = 'tiddly:u:userA:draft:test:1'

function readStored(): SavedDraft<FormState> | null {
  const raw = localStorage.getItem(KEY)
  return raw ? (JSON.parse(raw) as SavedDraft<FormState>) : null
}

describe('useDraftAutosave', () => {
  beforeEach(() => {
    localStorage.clear()
    setPageOwnerForTests('userA')
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('writes a snapshot after the interval while dirty, not per change', () => {
    const { rerender } = renderHook(
      ({ current, isDirty }: { current: FormState; isDirty: boolean }) =>
        useDraftAutosave({ storageKey: KEY, current, isDirty }),
      { initialProps: { current: { title: '', content: '' }, isDirty: false } },
    )

    rerender({ current: { title: 'a', content: 'typing' }, isDirty: true })
    expect(readStored()).toBeNull() // nothing until the interval fires

    act(() => vi.advanceTimersByTime(2100))
    expect(readStored()?.data).toEqual({ title: 'a', content: 'typing' })

    // Keep typing: the next snapshot captures the latest state.
    rerender({ current: { title: 'a', content: 'typing more' }, isDirty: true })
    act(() => vi.advanceTimersByTime(2100))
    expect(readStored()?.data.content).toBe('typing more')
  })

  it('clears the draft when the form returns to clean (saved)', () => {
    const { rerender } = renderHook(
      ({ current, isDirty }: { current: FormState; isDirty: boolean }) =>
        useDraftAutosave({ storageKey: KEY, current, isDirty }),
      { initialProps: { current: { title: '', content: '' }, isDirty: false } },
    )

    rerender({ current: { title: 'a', content: 'x' }, isDirty: true })
    act(() => vi.advanceTimersByTime(2100))
    expect(readStored()).not.toBeNull()

    // Save completes: original catches up, isDirty falls false.
    rerender({ current: { title: 'a', content: 'x' }, isDirty: false })
    expect(readStored()).toBeNull()
  })

  it('clearDraft removes the current key — the create path (:new -> :id) leaves no orphan', () => {
    // A successful CREATE navigates the editor to the new item id, changing
    // the key. clearDraft() (called from the save-success path, before the
    // key change matters) removes the ':new' draft so the next create isn't
    // offered stale, already-saved content.
    const NEW_KEY = 'tiddly:u:userA:draft:note:new'
    const { result, rerender } = renderHook(
      ({ storageKey, current, isDirty }: { storageKey: string; current: FormState; isDirty: boolean }) =>
        useDraftAutosave({ storageKey, current, isDirty }),
      { initialProps: { storageKey: NEW_KEY, current: { title: '', content: '' }, isDirty: false } },
    )

    // Type a new note; a snapshot lands under ':new'.
    rerender({ storageKey: NEW_KEY, current: { title: 'fresh', content: 'note' }, isDirty: true })
    act(() => vi.advanceTimersByTime(2100))
    expect(localStorage.getItem(NEW_KEY)).not.toBeNull()

    // Save success: clear, then the component re-keys to the created id.
    act(() => result.current.clearDraft())
    expect(localStorage.getItem(NEW_KEY)).toBeNull()

    rerender({ storageKey: 'tiddly:u:userA:draft:note:abc123', current: { title: 'fresh', content: 'note' }, isDirty: false })
    // A brand-new create session finds nothing lingering under ':new'.
    const { result: fresh } = renderHook(() =>
      useDraftAutosave<FormState>({ storageKey: NEW_KEY, current: { title: '', content: '' }, isDirty: false }),
    )
    expect(fresh.current.pendingDraft).toBeNull()
  })

  it('item-switch between two existing items preserves both drafts (clearDraft not involved)', () => {
    const KEY_A = 'tiddly:u:userA:draft:note:a'
    const KEY_B = 'tiddly:u:userA:draft:note:b'
    localStorage.setItem(KEY_B, JSON.stringify({ data: { title: 'b-draft', content: '' }, savedAt: Date.now() }))

    const { rerender } = renderHook(
      ({ storageKey, current, isDirty }: { storageKey: string; current: FormState; isDirty: boolean }) =>
        useDraftAutosave({ storageKey, current, isDirty }),
      { initialProps: { storageKey: KEY_A, current: { title: '', content: '' }, isDirty: false } },
    )

    // Edit item A, snapshot lands under A.
    rerender({ storageKey: KEY_A, current: { title: 'a-edit', content: '' }, isDirty: true })
    act(() => vi.advanceTimersByTime(2100))
    expect(localStorage.getItem(KEY_A)).not.toBeNull()

    // Navigate to item B without saving: A's draft must survive, B's is intact.
    rerender({ storageKey: KEY_B, current: { title: 'b', content: '' }, isDirty: false })
    expect(localStorage.getItem(KEY_A)).not.toBeNull()
    expect(localStorage.getItem(KEY_B)).not.toBeNull()

    // A closing page writes neither item: B's form is clean, and it is not A's text.
    act(() => closePage('signed-out'))
    expect(JSON.parse(localStorage.getItem(KEY_A) ?? 'null')?.data.title).toBe('a-edit')
    expect(JSON.parse(localStorage.getItem(KEY_B) ?? 'null')?.data.title).toBe('b-draft')
  })

  it('mounting clean over a lingering draft does NOT delete it — it becomes the restore prompt', () => {
    const lingering: SavedDraft<FormState> = {
      data: { title: 'recovered', content: 'from a crash' },
      savedAt: Date.now() - 60_000,
    }
    localStorage.setItem(KEY, JSON.stringify(lingering))

    const { result } = renderHook(() =>
      useDraftAutosave<FormState>({
        storageKey: KEY,
        current: { title: 'server copy', content: 'server copy' },
        isDirty: false,
      }),
    )

    expect(result.current.pendingDraft?.data.title).toBe('recovered')
    expect(readStored()).not.toBeNull() // still in storage until the user decides
  })

  it('restoreDraft hands back the data and resolves the prompt', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ data: { title: 't', content: 'c' }, savedAt: Date.now() }),
    )
    const { result } = renderHook(() =>
      useDraftAutosave<FormState>({
        storageKey: KEY,
        current: { title: '', content: '' },
        isDirty: false,
      }),
    )

    let restored: FormState | null = null
    act(() => {
      restored = result.current.restoreDraft()
    })
    expect(restored).toEqual({ title: 't', content: 'c' })
    expect(result.current.pendingDraft).toBeNull()
  })

  it('discardDraft deletes the stored draft and resolves the prompt', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ data: { title: 't', content: 'c' }, savedAt: Date.now() }),
    )
    const { result } = renderHook(() =>
      useDraftAutosave<FormState>({
        storageKey: KEY,
        current: { title: '', content: '' },
        isDirty: false,
      }),
    )

    act(() => {
      result.current.discardDraft()
    })
    expect(result.current.pendingDraft).toBeNull()
    expect(readStored()).toBeNull()
  })

  it('disabled (read-only) never writes and surfaces no prompt', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ data: { title: 't', content: 'c' }, savedAt: Date.now() }),
    )
    const { result, rerender } = renderHook(
      ({ current, isDirty }: { current: FormState; isDirty: boolean }) =>
        useDraftAutosave({ storageKey: KEY, current, isDirty, disabled: true }),
      { initialProps: { current: { title: '', content: '' }, isDirty: false } },
    )

    expect(result.current.pendingDraft).toBeNull()
    rerender({ current: { title: 'x', content: 'y' }, isDirty: true })
    act(() => vi.advanceTimersByTime(5000))
    // The lingering draft is untouched and no new snapshot replaced it.
    expect(readStored()?.data.title).toBe('t')
  })

  it('corrupt stored JSON is treated as no draft', () => {
    localStorage.setItem(KEY, '{not json')
    const { result } = renderHook(() =>
      useDraftAutosave<FormState>({
        storageKey: KEY,
        current: { title: '', content: '' },
        isDirty: false,
      }),
    )
    expect(result.current.pendingDraft).toBeNull()
  })

  it('reads, writes, and removes nothing with no key, as on a page with no owner', () => {
    const stored = JSON.stringify({ data: { title: 'stored', content: '' }, savedAt: 1 })
    localStorage.setItem(KEY, stored)
    const { result, rerender } = renderHook(
      ({ current, isDirty }: { current: FormState; isDirty: boolean }) =>
        useDraftAutosave<FormState>({ storageKey: null, current, isDirty }),
      { initialProps: { current: { title: '', content: '' }, isDirty: false } },
    )
    expect(result.current.pendingDraft).toBeNull()

    rerender({ current: { title: 'typed', content: '' }, isDirty: true })
    act(() => vi.advanceTimersByTime(2100))
    expect(Object.keys(localStorage)).toEqual([KEY])

    act(() => result.current.discardDraft())
    act(() => result.current.clearDraft())
    rerender({ current: { title: 'typed again', content: '' }, isDirty: true })
    act(() => closePage('signed-out'))
    expect(Object.keys(localStorage)).toEqual([KEY])
    expect(localStorage.getItem(KEY)).toBe(stored)
  })

  it('re-arms when the storage key changes (navigating between items)', () => {
    const otherKey = 'tiddly:u:userA:draft:test:2'
    localStorage.setItem(
      otherKey,
      JSON.stringify({ data: { title: 'other', content: '' }, savedAt: Date.now() }),
    )
    const { result, rerender } = renderHook(
      ({ storageKey }: { storageKey: string }) =>
        useDraftAutosave<FormState>({
          storageKey,
          current: { title: '', content: '' },
          isDirty: false,
        }),
      { initialProps: { storageKey: KEY } },
    )
    expect(result.current.pendingDraft).toBeNull()

    rerender({ storageKey: otherKey })
    expect(result.current.pendingDraft?.data.title).toBe('other')
  })

  describe('when the page closes', () => {
    interface Props { storageKey?: string; current: FormState; isDirty: boolean; disabled?: boolean }

    function useHook({ storageKey = KEY, current, isDirty, disabled }: Props): ReturnType<typeof useDraftAutosave<FormState>> {
      return useDraftAutosave({ storageKey, current, isDirty, disabled })
    }

    const clean: Props = { current: { title: '', content: '' }, isDirty: false }
    const typed = (title: string): Props => ({ current: { title, content: '' }, isDirty: true })

    function Editor(props: Props & { capture?: (result: ReturnType<typeof useHook>) => void }): ReactNode {
      const result = useHook(props)
      props.capture?.(result)
      return null
    }

    /**
     * React's order on an account change: the editor's layout cleanup, then the
     * boundary's layout effect that closes the page, then the editor's passive cleanup.
     */
    function AccountChange(props: Props & { show: boolean; capture?: (result: ReturnType<typeof useHook>) => void }): ReactNode {
      const { show } = props
      useLayoutEffect(() => {
        if (!show) closePage('account-changed')
      }, [show])
      return show ? createElement(Editor, props) : null
    }

    it.each<PageCloseReason>(['signed-out', 'set-aside', 'account-changed'])(
      'writes the latest text at once when the page closes (%s)',
      (reason) => {
        const { rerender } = renderHook(useHook, { initialProps: clean })
        rerender(typed('first'))
        rerender(typed('latest words'))

        act(() => closePage(reason))

        expect(readStored()?.data.title).toBe('latest words')
      },
    )

    it("writes the latest text when an account change unmounts the editor in the commit that closes the page", () => {
      const { rerender } = render(createElement(AccountChange, { show: true, ...typed('typed under A') }))

      rerender(createElement(AccountChange, { show: false, ...typed('typed under A') }))

      expect(readStored()?.data.title).toBe('typed under A')
    })

    it('writes nothing when the editor is clean or read-only', () => {
      renderHook(useHook, { initialProps: clean })
      renderHook(useHook, { initialProps: { ...typed('read only'), storageKey: 'tiddly:u:userA:draft:test:ro', disabled: true } })

      act(() => closePage('signed-out'))

      expect(localStorage.length).toBe(0)
    })

    it.each<PageCloseReason>(['signed-out', 'set-aside'])(
      'writes nothing when the page closes (%s) right after clearDraft(), before the clean form renders',
      (reason) => {
        const { result, rerender } = renderHook(useHook, { initialProps: clean })
        rerender(typed('saved'))
        act(() => vi.advanceTimersByTime(2100))

        act(() => result.current.clearDraft())
        act(() => closePage(reason))

        expect(readStored()).toBeNull()
      },
    )

    it('writes nothing when an account change unmounts the editor right after clearDraft()', () => {
      let latest: ReturnType<typeof useHook> | undefined
      const capture = (result: ReturnType<typeof useHook>): void => { latest = result }
      const { rerender } = render(createElement(AccountChange, { show: true, capture, ...typed('saved') }))
      act(() => latest?.clearDraft())

      rerender(createElement(AccountChange, { show: false, capture, ...typed('saved') }))

      expect(readStored()).toBeNull()
    })

    it('does not write an interval snapshot after clearDraft() while the form still renders dirty', () => {
      const { result, rerender } = renderHook(useHook, { initialProps: clean })
      rerender(typed('saved'))
      act(() => result.current.clearDraft())

      act(() => vi.advanceTimersByTime(2100))

      expect(readStored()).toBeNull()
    })

    it('writes nothing when the page closes right after a revert in place', () => {
      const { rerender } = renderHook(useHook, { initialProps: clean })
      rerender(typed('edit'))
      act(() => vi.advanceTimersByTime(2100))
      rerender(clean)

      act(() => closePage('signed-out'))

      expect(readStored()).toBeNull()
    })

    it("writes nothing after the prompt's Discard on a form with no edits", () => {
      const lingering = JSON.stringify({ data: { title: 'old draft', content: '' }, savedAt: 1 })
      localStorage.setItem(KEY, lingering)
      const untouched = renderHook(useHook, { initialProps: clean })
      act(() => untouched.result.current.discardDraft())
      act(() => closePage('signed-out'))
      expect(readStored()).toBeNull()
    })

    it("writes the text typed before the prompt's Discard when the page closes", () => {
      localStorage.setItem(KEY, JSON.stringify({ data: { title: 'old draft', content: '' }, savedAt: 1 }))
      const { result, rerender } = renderHook(useHook, { initialProps: clean })
      rerender(typed('new edit'))
      act(() => result.current.discardDraft())

      act(() => closePage('signed-out'))

      expect(readStored()?.data.title).toBe('new edit')
    })

    it('writes once per close: an unmount after the close-time write writes nothing more', () => {
      const { rerender, unmount } = renderHook(useHook, { initialProps: clean })
      rerender(typed('written at close'))
      act(() => closePage('signed-out'))
      expect(readStored()?.data.title).toBe('written at close')

      localStorage.removeItem(KEY)
      unmount()

      expect(readStored()).toBeNull()
    })

    it("does not let a previous item's clearDraft() stop the next item's draft", () => {
      const NEXT = 'tiddly:u:userA:draft:test:2'
      const { result, rerender } = renderHook(useHook, { initialProps: clean })
      rerender(typed('first item'))
      const clearFirst = result.current.clearDraft
      rerender({ ...typed('second item'), storageKey: NEXT })

      act(() => clearFirst())
      act(() => closePage('signed-out'))

      expect(JSON.parse(localStorage.getItem(NEXT) ?? 'null')?.data.title).toBe('second item')
    })

    it('writes no draft for either item when the form moves to a clean item before any autosave and the page closes', () => {
      const NEXT = 'tiddly:u:userA:draft:test:2'
      const { rerender } = renderHook(useHook, { initialProps: clean })
      rerender(typed('not yet autosaved'))
      rerender({ ...clean, storageKey: NEXT })

      act(() => closePage('signed-out'))

      expect(readStored()).toBeNull()
      expect(localStorage.getItem(NEXT)).toBeNull()
    })

    it('writes an edit made after clearDraft() while the form stayed dirty, at the next autosave and at close', () => {
      const { result, rerender } = renderHook(useHook, { initialProps: clean })
      rerender(typed('saved'))
      act(() => result.current.clearDraft())
      rerender(typed('typed after the save'))

      act(() => vi.advanceTimersByTime(2100))
      expect(readStored()?.data.title).toBe('typed after the save')

      localStorage.removeItem(KEY)
      act(() => closePage('signed-out'))
      expect(readStored()?.data.title).toBe('typed after the save')
    })

    it('keeps writes off after clearDraft() through a render with no edit', () => {
      const saved = typed('saved')
      const { result, rerender } = renderHook(useHook, { initialProps: clean })
      rerender(saved)
      act(() => result.current.clearDraft())
      rerender(saved)

      act(() => vi.advanceTimersByTime(2100))
      expect(readStored()).toBeNull()
      act(() => closePage('signed-out'))
      expect(readStored()).toBeNull()
    })

    it('writes nothing when the editor unmounts on an open page', () => {
      const { rerender, unmount } = renderHook(useHook, { initialProps: clean })
      rerender(typed('a'))
      act(() => vi.advanceTimersByTime(2100))
      rerender(typed('ab, abandoned'))

      unmount()

      expect(readStored()?.data.title).toBe('a')
    })

    it('does not throw when the close-time write throws', () => {
      const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { rerender } = render(createElement(AccountChange, { show: true, ...typed('too big') }))
      const hook = renderHook(useHook, { initialProps: { ...typed('too big'), storageKey: 'tiddly:u:userA:draft:test:2' } })

      expect(() => rerender(createElement(AccountChange, { show: false, ...typed('too big') }))).not.toThrow()
      expect(() => hook.unmount()).not.toThrow()
      expect(warn).not.toHaveBeenCalled()
      setItem.mockRestore()
      warn.mockRestore()
    })
  })
})
