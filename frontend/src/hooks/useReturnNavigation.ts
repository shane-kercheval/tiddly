/**
 * Hook for consistent "return to list" navigation.
 *
 * Provides:
 * - navigateBack(): Navigate to the previous list (uses returnTo state or falls back to /app/content)
 * - createReturnState(extra?): Create location state with the current URL and any extra fields, stamped with
 *   the page owner, for use when navigating to detail pages
 *
 * Usage:
 * ```tsx
 * // In a list page, when navigating to a detail page:
 * const { createReturnState } = useReturnNavigation()
 * navigate(`/app/notes/${note.id}`, { state: createReturnState({ selectedContentIndex }) })
 *
 * // In a detail page, when navigating back:
 * const { navigateBack } = useReturnNavigation()
 * navigateBack()
 * ```
 */
import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useOwnedLocationState, withPageOwner } from './useOwnedLocationState'

interface ReturnNavigationState {
  returnTo?: string
}

interface UseReturnNavigationResult {
  /** Navigate back to the previous list (or /app/content if no returnTo) */
  navigateBack: () => void
  /** The returnTo URL from location state, if present */
  returnTo: string | undefined
  /** Create state with the current URL and the extra fields, stamped so the detail page can read it */
  createReturnState: (extra?: Record<string, unknown>) => ReturnNavigationState & { pageOwner: string | null }
}

export function useReturnNavigation(): UseReturnNavigationResult {
  const location = useLocation()
  const navigate = useNavigate()

  const locationState = useOwnedLocationState<ReturnNavigationState & Record<string, unknown>>()
  const returnTo = locationState?.returnTo

  const navigateBack = useCallback((): void => {
    // Forward any extra state (e.g. selectedContentIndex) back to the list page
    const restState = Object.fromEntries(
      Object.entries(locationState ?? {}).filter(([k]) => k !== 'returnTo')
    )
    const destination = returnTo ?? '/app/content'
    if (Object.keys(restState).length > 0) {
      navigate(destination, { state: withPageOwner(restState) })
    } else {
      navigate(destination)
    }
  }, [navigate, returnTo, locationState])

  const createReturnState = useCallback(
    (extra?: Record<string, unknown>): ReturnNavigationState & { pageOwner: string | null } =>
      withPageOwner({ returnTo: location.pathname + location.search, ...extra }),
    [location.pathname, location.search],
  )

  return { navigateBack, returnTo, createReturnState }
}
