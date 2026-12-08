import { matchPath, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { isDevMode } from '../config'
import { LoadingSpinnerPage } from './ui'
import { useAuthStatus } from '../hooks/useAuthStatus'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { DELETE_ACCOUNT_PATH } from '../utils/accountDeletionSignals'
import { AccountDeletionNotice } from './AccountDeletionNotice'
import type { ReturnToNavigationState } from '../utils/returnTo'

/**
 * Error display component shown when the auth provider encounters an error.
 */
function AuthErrorDisplay({ message }: { message: string }): ReactNode {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="alert-error max-w-md rounded-lg p-6 text-center">
        <h2 className="mb-2 text-lg font-semibold">
          Authentication Error
        </h2>
        <p>{message}</p>
        <button
          onClick={() => window.location.reload()}
          className="btn-danger mt-4"
        >
          Try Again
        </button>
      </div>
    </div>
  )
}

/**
 * Protected route wrapper that requires authentication (production mode).
 *
 * Two different unauthenticated states, two different behaviors (the
 * session-expiry contract requires no navigation on mid-use expiry):
 * - ARRIVED signed-out: a cold visit redirects to `/?returnTo=...` with
 *   `{ autoOpenSignIn: true }` so the deep link survives sign-in; a
 *   deliberate logout redirects to plain `/` with no target or state.
 * - BECAME signed-out mid-use (session expired or was revoked; Clerk's
 *   background refresh flips the client signed-out even before any API 401):
 *   stay mounted (unmounting destroys in-memory editor state) and raise the
 *   in-place re-auth dialog.
 */
function AuthenticatedRoute(): ReactNode {
  const { isAuthenticated, isLoading, error, userId } = useAuthStatus()
  const location = useLocation()
  const markExpired = useSessionExpiryStore((state) => state.markExpired)
  const deliberateLogout = useSessionExpiryStore((state) => state.deliberateLogout)
  const deletionPending = useSessionExpiryStore((state) => state.deletionPending)
  const deletingUserId = useSessionExpiryStore((state) => state.deletingUserId)
  const confirmation = useSessionExpiryStore((state) => state.deletionConfirmation)
  const teardownInProgress = useSessionExpiryStore((state) => state.accountDeleted)
  // Sticky "has been signed in during this mount" — render-adjust pattern,
  // so the became-signed-out decision is available in the same render.
  const [wasAuthenticated, setWasAuthenticated] = useState(isAuthenticated)
  // Clerk clears userId at sign-out, so keep the identity whose session just ended.
  const [lastUserId, setLastUserId] = useState(isAuthenticated ? userId : null)
  if (isAuthenticated && userId !== null && userId !== lastUserId) {
    setLastUserId(userId)
  }
  if (isAuthenticated && !wasAuthenticated) {
    setWasAuthenticated(true)
  }

  const onDeletionPage = matchPath(DELETE_ACCOUNT_PATH, location.pathname) !== null
  const accountInTab = isAuthenticated ? userId : lastUserId
  const holdingForDeletion =
    onDeletionPage && deletionPending && deletingUserId !== null && accountInTab === deletingUserId
  const showingDeletionResult = confirmation !== null && (confirmation.userId === accountInTab ||
    (confirmation.userId === null && !isAuthenticated))
  const sessionDiedMidUse =
    !isAuthenticated && wasAuthenticated && !deliberateLogout && !holdingForDeletion && !showingDeletionResult

  useEffect(() => {
    if (sessionDiedMidUse) {
      markExpired()
    }
  }, [sessionDiedMidUse, markExpired])

  if (holdingForDeletion) {
    return <Outlet />
  }

  if (showingDeletionResult) {
    if (onDeletionPage) return <Outlet />
    return (
      <main className="mx-auto max-w-xl px-4 py-6">
        <AccountDeletionNotice showLink={!teardownInProgress} />
      </main>
    )
  }

  if (isLoading) {
    return <LoadingSpinnerPage label="Authenticating..." />
  }

  if (error) {
    return <AuthErrorDisplay message={error.message} />
  }

  if (!isAuthenticated && !sessionDiedMidUse) {
    if (deliberateLogout) {
      return <Navigate to="/" replace />
    }
    const target = `${location.pathname}${location.search}${location.hash}`
    const state: ReturnToNavigationState = { autoOpenSignIn: true }
    return <Navigate to={`/?returnTo=${encodeURIComponent(target)}`} state={state} replace />
  }

  return <Outlet />
}

/**
 * Protected route wrapper that requires authentication.
 * In dev mode, all access is allowed without authentication.
 */
export function ProtectedRoute(): ReactNode {
  // In dev mode, allow all access without authentication
  if (isDevMode) {
    return <Outlet />
  }

  return <AuthenticatedRoute />
}
