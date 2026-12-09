/**
 * Navigation state can carry a whole note or prompt, and the browser keeps it
 * in the tab's history across documents. Each entry is stamped with the page
 * owner and read only on a page with the same owner. Every reader goes through
 * useOwnedLocationState; an eslint rule rejects the common ways to read it elsewhere, not every way.
 */
import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { getPageOwnerId, usePageOwner } from '../utils/pageSession'

export function withPageOwner<T extends object>(state: T): T & { pageOwner: string | null } {
  return { ...state, pageOwner: getPageOwnerId() }
}

/**
 * The entry's state without its stamp, or undefined when the stamp is not the
 * page owner's. Compares with the page owner, not the live user ID, which is
 * null while the owner is signed out behind the session-expired dialog.
 */
export function useOwnedLocationState<T extends object>(): T | undefined {
  const { state } = useLocation()
  const { userId } = usePageOwner()
  return useMemo(() => {
    if (typeof state !== 'object' || state === null) return undefined
    const { pageOwner, ...rest } = state as Record<string, unknown>
    // Three separate checks: a missing stamp and a page with no owner must not match each other.
    if (typeof pageOwner !== 'string') return undefined
    if (userId === null) return undefined
    if (pageOwner !== userId) return undefined
    return rest as T
  }, [state, userId])
}
