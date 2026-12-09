/**
 * Draft autosave for the content editors (migration plan M3, step 8).
 *
 * Independent scope from the session-expiry contract: step 7 fully handles
 * expiry on a live page; drafts protect against what no expiry UX can — the
 * page dying with unsaved work in it (Cmd+W, Cmd+Q, browser crash, power
 * loss). Bonus interaction: a draft also rescues step 7's one degraded case,
 * a blocked re-auth popup.
 *
 * History note: a per-component version of this was removed in #52 as
 * redundant with beforeunload warnings — which don't cover crash/power-loss
 * or session expiry. M3 reinstates it deliberately, as one shared hook.
 *
 * PERFORMANCE GUARDRAIL: the form state is serialized ONLY inside a periodic
 * (2s) snapshot callback while dirty, never per keystroke or change event —
 * that boundary is the entire difference between imperceptible and typing
 * lag. (A snapshot interval rather than a trailing debounce, so sustained
 * typing still checkpoints every 2s instead of only at pauses; loss is capped
 * at the interval.) The localStorage write itself is sub-millisecond at
 * Tiddly note sizes.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isPageClosed, onPageClose } from '../utils/pageSession'

const DEBOUNCE_MS = 2000

export interface SavedDraft<T> {
  data: T
  savedAt: number
}

interface UseDraftAutosaveOptions<T> {
  /** Unique per item and account, from `draftKey`. Null on a page with no owner: nothing is read or written. */
  storageKey: string | null
  /** The live form state. Read inside the debounced callback only. */
  current: T
  /** Drafts are written only while there are unsaved changes. */
  isDirty: boolean
  /** Read-only views never write drafts. */
  disabled?: boolean
}

interface UseDraftAutosaveResult<T> {
  /**
   * A draft left over from a previous session, surfaced once on mount for a
   * restore prompt. Null when none exists or after restore/discard resolves it.
   */
  pendingDraft: SavedDraft<T> | null
  /** Accept the pending draft: returns its data for the caller to apply. */
  restoreDraft: () => T | null
  /** Reject the pending draft and delete it from storage. */
  discardDraft: () => void
  /**
   * Delete the current key's stored draft. MUST be called from the
   * save-success path, immediately after the save resolves: a successful
   * CREATE navigates to the new item's id, changing the storage key before
   * the isDirty inference could clear the ':new' entry — and only the save
   * path can distinguish "saved" (clear it) from "abandoned mid-create"
   * (keep it recoverable), since both leave the key behind.
   */
  clearDraft: () => void
}

function readDraft<T>(storageKey: string | null): SavedDraft<T> | null {
  if (storageKey === null) return null
  try {
    const stored = localStorage.getItem(storageKey)
    if (!stored) return null
    const parsed = JSON.parse(stored) as SavedDraft<T>
    if (typeof parsed?.savedAt !== 'number' || parsed.data === undefined) return null
    return parsed
  } catch {
    return null
  }
}

function writeDraft<T>(storageKey: string | null, data: T): void {
  if (storageKey === null) return
  try {
    const draft: SavedDraft<T> = { data, savedAt: Date.now() }
    localStorage.setItem(storageKey, JSON.stringify(draft))
  } catch {
    // Quota exceeded or storage unavailable — drafts are best-effort.
  }
}

function removeDraft(storageKey: string | null): void {
  if (storageKey === null) return
  try {
    localStorage.removeItem(storageKey)
  } catch {
    // Storage unavailable: nothing to clean up.
  }
}

export function useDraftAutosave<T>({
  storageKey,
  current,
  isDirty,
  disabled = false,
}: UseDraftAutosaveOptions<T>): UseDraftAutosaveResult<T> {
  // Captured once per storageKey before any write/clear can run, so a
  // lingering draft survives long enough to be offered back to the user.
  const [pendingDraft, setPendingDraft] = useState<SavedDraft<T> | null>(() =>
    disabled ? null : readDraft<T>(storageKey),
  )

  // Re-arm when the key changes (e.g. navigating between items that reuse the
  // mounted component) — the render-adjust pattern, not an effect, so the new
  // key's lingering draft is visible on the very first render.
  const [armedKey, setArmedKey] = useState(storageKey)
  if (armedKey !== storageKey) {
    setArmedKey(storageKey)
    setPendingDraft(disabled ? null : readDraft<T>(storageKey))
  }

  // The interval, the page-close listener, and the unmount each read these at
  // the moment they write, never a value captured when their effect was set up.
  // Updated in layout effects, so a pagehide that arrives before the passive
  // effects run still finds the latest text.
  const currentRef = useRef(current)
  // Keyed, so an item switch can never mistake the previous item's dirtiness
  // for this one's and delete a draft it shouldn't. `dirty` is whether a write
  // is allowed; no write changes it, or a later revert would leave a stale draft.
  const wasDirtyRef = useRef<{ key: string | null; dirty: boolean }>({ key: storageKey, dirty: false })
  const disabledRef = useRef(disabled)
  // The key a close-time write went to, so one close writes at most once.
  const closeWriteRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    currentRef.current = current
    disabledRef.current = disabled
  })

  useLayoutEffect(() => {
    if (disabled) return
    const marker = wasDirtyRef.current
    if (!isDirty) {
      if (marker.key !== storageKey) {
        // A clean form for another item: the previous item's text is not in it, so write nothing under either key.
        wasDirtyRef.current = { key: storageKey, dirty: false }
      } else if (marker.dirty) {
        // Clean state after having been dirty means the work was saved (or
        // reverted) — the draft's job is done. The mount-time clean state must
        // NOT clear: it would delete the lingering draft before the user
        // answers the restore prompt.
        wasDirtyRef.current = { key: storageKey, dirty: false }
        removeDraft(storageKey)
      }
      return
    }
    // Runs on every edit, so an edit after clearDraft() turns writes back on; a render with the same form does not.
    if (marker.key !== storageKey || !marker.dirty) {
      wasDirtyRef.current = { key: storageKey, dirty: true }
    }
  }, [current, isDirty, storageKey, disabled])

  useEffect(() => {
    if (disabled || !isDirty) return
    const interval = setInterval(() => {
      const { key, dirty } = wasDirtyRef.current
      if (dirty && !disabledRef.current) writeDraft(key, currentRef.current)
    }, DEBOUNCE_MS)
    return () => clearInterval(interval)
  }, [isDirty, storageKey, disabled])

  // A closing page unmounts or reloads the editor without asking, so it writes
  // the unsaved text first. An unmount on an open page writes nothing.
  const writeOnClose = useCallback((): void => {
    const { key, dirty } = wasDirtyRef.current
    if (!dirty || disabledRef.current || closeWriteRef.current === key) return
    closeWriteRef.current = key
    writeDraft(key, currentRef.current)
  }, [])

  useLayoutEffect(() => onPageClose(writeOnClose), [writeOnClose])

  // On an account change the page closes after the layout cleanup above, in
  // the same commit, so this passive cleanup writes instead.
  useEffect(() => () => {
    if (isPageClosed()) writeOnClose()
  }, [writeOnClose])

  const restoreDraft = useCallback((): T | null => {
    const draft = pendingDraft
    setPendingDraft(null)
    return draft ? draft.data : null
  }, [pendingDraft])

  // Leaves the write flag alone: text typed before answering the prompt is the
  // person's current edit, not the draft they discarded.
  const discardDraft = useCallback((): void => {
    setPendingDraft(null)
    removeDraft(storageKey)
  }, [storageKey])

  const clearDraft = useCallback((): void => {
    // A save can resolve after the editor moved to another item; that item's flag stays on.
    if (wasDirtyRef.current.key === storageKey) {
      wasDirtyRef.current = { key: storageKey, dirty: false }
    }
    removeDraft(storageKey)
  }, [storageKey])

  return { pendingDraft, restoreDraft, discardDraft, clearDraft }
}
