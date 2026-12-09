import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/clerk-react'
import { useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { config, isDevMode } from '../config'
import { setupAuthInterceptor } from '../services/api'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runAccountDeletedTeardown } from '../utils/accountDeletedTeardown'
import { resetDeletionFeedbackSession } from '../utils/accountDeletionAttempt'
import {
  closePage,
  DEV_USER_ID,
  isPageClosed,
  setPageOwnerEmail,
  trackSignOut,
  usePageClosedReason,
  usePageOwner,
} from '../utils/pageSession'
import { queryClient } from '../queryClient'
import { preparePageOwner } from '../utils/preparePageOwner'
import { toSafeReturnTo } from '../utils/returnTo'
import { AuthSeamProvider } from './AuthSeamProvider'
import { ClosedPageGate, ClosedPageScreen } from './ClosedPageScreen'
import type { AuthActions } from '../hooks/useAuthActions'
import type { AuthStatus } from '../hooks/useAuthStatus'

/** Clerk may hand the router an absolute URL; compare and navigate path-relative. */
function stripOrigin(to: string): string {
  return to.startsWith(window.location.origin)
    ? to.slice(window.location.origin.length) || '/'
    : to
}

function isSameLocation(to: string): boolean {
  const target = stripOrigin(to)
  const currentWithoutHash = window.location.pathname + window.location.search
  const currentWithHash = currentWithoutHash + window.location.hash
  // Treat a hashless match as same-location too so SessionExpiredDialog and any
  // hash-stripped Clerk redirect remain no-ops on hashed URLs.
  return (
    target === currentWithHash ||
    (!target.includes('#') && target === currentWithoutHash)
  )
}

interface AuthProviderProps {
  children: ReactNode
}

// Stable no-op actions for dev mode: the app never renders login/logout
// controls there, but the seam must still resolve everywhere.
const DEV_ACTIONS: AuthActions = {
  login: () => console.warn('[auth] login() is a no-op in dev mode'),
  logout: () => console.warn('[auth] logout() is a no-op in dev mode'),
}

const DEV_STATUS = {
  isAuthenticated: true,
  isLoading: false,
  error: null,
  userId: DEV_USER_ID,
  userEmail: null,
} as const

// Clerk reports an account before the boundary has recorded it as the page owner.
const AWAITING_OWNER_STATUS: AuthStatus = {
  isAuthenticated: false,
  isLoading: true,
  error: null,
  userId: null,
  userEmail: null,
}

interface ClerkEmailSource {
  id: string
  primaryEmailAddress?: { emailAddress?: string } | null
  emailAddresses?: { emailAddress?: string }[]
}

function accountEmail(user: ClerkEmailSource | null | undefined): string | null {
  return user?.primaryEmailAddress?.emailAddress?.trim() || user?.emailAddresses?.[0]?.emailAddress?.trim() || null
}

/** Clerk's account, only once it is signed in: loading and a pending sign-up both report none. */
function useSignedInUserId(): string | null {
  const { isLoaded, isSignedIn, userId } = useAuth()
  return isLoaded && isSignedIn && userId ? userId : null
}

// Applied to every prebuilt Clerk surface (sign-in/sign-up modals, the
// session-expiry dialog's <SignIn>, <UserProfile />): brand-align with
// Tiddly's UI (gray-900 primary actions, rounded-lg) and center modals
// vertically — Clerk's default floats them near the top, unlike our own
// dialogs (session expiry), which center.
const CLERK_APPEARANCE = {
  variables: {
    colorPrimary: '#111827', // Tailwind gray-900, matching our primary buttons
    colorText: '#111827', // gray-900 — our heading/body text color
    colorTextSecondary: '#6b7280', // gray-500 — our secondary text
    borderRadius: '0.5rem', // rounded-lg
    fontFamily: 'inherit', // use the app's font stack, not Clerk's default
  },
  elements: {
    modalBackdrop: { alignItems: 'center' },
    // Flatten the component card to match our settings cards (bordered, no
    // drop shadow) so <UserProfile /> reads as part of the page, not an embed.
    cardBox: 'shadow-none border border-gray-200',
  },
}

/**
 * Bridges the Clerk SDK onto the seam: status (isAuthenticated/loading/
 * error/userId/userEmail) and actions (login/logout). This component is the
 * only place SDK hooks are read for seam purposes — call sites consume
 * useAuthStatus()/useAuthActions() and never the SDK (lint-enforced).
 *
 * Login opens Clerk's prebuilt modal (no hosted-page redirect). Without an
 * explicit returnTo, Clerk's modal returns the user to the page they signed in
 * from; on `/`, the landing page then redirects signed-in users into the app.
 * A returnTo (sanitized here, where it becomes a navigation target) overrides
 * that.
 *
 * When the same account signs back in after its session expired, the query
 * cache and parked requests stay, and the parked requests are sent. A different
 * account and a deliberate logout both close the page (PageOwnerBoundary).
 */
function AuthSeamProviderProd({ children }: AuthProviderProps): ReactNode {
  const { isLoaded, isSignedIn, sessionId, userId } = useAuth()
  const { user } = useUser()
  const clerk = useClerk()
  const pageOwner = usePageOwner()
  const signedInUserId = useSignedInUserId()
  const previousSessionId = useRef(sessionId)

  useLayoutEffect(() => {
    if (!isLoaded) return
    if (isSignedIn && previousSessionId.current !== sessionId) resetDeletionFeedbackSession()
    previousSessionId.current = sessionId
  }, [isLoaded, isSignedIn, sessionId])

  const actions = useMemo<AuthActions>(
    () => ({
      login: ({ mode = 'login', returnTo } = {}) => {
        const target = returnTo ? toSafeReturnTo(returnTo) : null
        if (mode === 'signup') {
          void clerk.openSignUp(
            target
              ? { forceRedirectUrl: target, signInForceRedirectUrl: target }
              : {},
          )
        } else {
          void clerk.openSignIn(
            target
              ? { forceRedirectUrl: target, signUpForceRedirectUrl: target }
              : {},
          )
        }
      },
      logout: () => {
        if (isPageClosed()) return
        // First, so the request gate refuses at once and open editors write their drafts.
        closePage('signed-out')
        resetDeletionFeedbackSession()
        queryClient.clear()
        useSessionExpiryStore.getState().reset()
        // Tell ProtectedRoute the coming signed-out transition is deliberate,
        // so it navigates instead of raising the expiry dialog.
        useSessionExpiryStore.getState().beginDeliberateLogout()
        // The exit loads / once this settles, either way.
        trackSignOut(() => clerk.signOut({ redirectUrl: window.location.origin }))
      },
    }),
    [clerk],
  )

  // Only a hard init failure ('error': clerk-js failed to load) blocks auth
  // and surfaces ProtectedRoute's recovery screen; 'degraded' means partially
  // operational — the app still functions, so it is deliberately not fatal.
  // isLoading must drop when errored, or the loading branch would mask the
  // error screen forever (isLoaded never becomes true on a failed init).
  const initFailed = clerk.status === 'error'
  // Until the boundary records the account as the page owner, no component may
  // act as it: the request gate would refuse its token.
  const awaitingOwner = signedInUserId !== null && pageOwner.userId === null

  return (
    <AuthSeamProvider
      status={awaitingOwner ? AWAITING_OWNER_STATUS : {
        isAuthenticated: isSignedIn ?? false,
        isLoading: !isLoaded && !initFailed,
        error: initFailed
          ? new Error('Authentication service failed to load. Please try again.')
          : null,
        userId: userId ?? null,
        userEmail: user?.primaryEmailAddress?.emailAddress ?? null,
      }}
      actions={actions}
    >
      {children}
    </AuthSeamProvider>
  )
}

/**
 * Keeps one loaded page for one account. The first account that signs in
 * becomes the page owner. Another account closes the page: the render that
 * first has its ID shows the neutral screen instead of `children`, so nothing
 * of the owner's renders under it, and a new document loads for it.
 * Whether `children` render follows the page owner, never Clerk's current user:
 * the owner signed out or Clerk loading keeps the page as it is.
 */
function PageOwnerBoundary({ children }: AuthProviderProps): ReactNode {
  const signedInUserId = useSignedInUserId()
  const { user } = useUser()
  const owner = usePageOwner()
  const closedReason = usePageClosedReason()
  const accountChanged = owner.userId !== null && signedInUserId !== null && signedInUserId !== owner.userId
  const signedInEmail = user && user.id === signedInUserId ? accountEmail(user) : null

  useLayoutEffect(() => {
    if (isPageClosed()) return
    if (accountChanged) {
      closePage('account-changed')
      // In this commit, so no list of the owner's survives it, including in React Query Devtools.
      queryClient.clear()
      return
    }
    if (signedInUserId === null) return
    // Here, before useAuthStatus reports the account: an editor reads its stored draft on its first render.
    preparePageOwner(signedInUserId, true)
    setPageOwnerEmail(signedInEmail)
  }, [accountChanged, signedInUserId, signedInEmail])

  const reason = closedReason ?? (accountChanged ? 'account-changed' : null)
  if (reason !== null) return <ClosedPageScreen reason={reason} />
  return children
}

/**
 * Registers with the API client, while mounted, how to get a token, what to do
 * when the server reports an account deleted, and which account Clerk has
 * active. The interceptors themselves are installed once, in services/api.tsx.
 *
 * getToken() returns clerk-js's cached session token, which Clerk refreshes in
 * the background. The interceptor passes `{ skipCache: true }` on its one 401
 * retry to get a new one.
 */
function AuthInterceptorSetup({ children }: AuthProviderProps): ReactNode {
  const { getToken } = useAuth()
  const clerk = useClerk()
  const onAccountDeleted = useCallback((targetUserId: string | null): void => {
    runAccountDeletedTeardown({ targetUserId, clerk })
  }, [clerk])

  // A layout effect, so the registration exists before any child's passive effect sends a request.
  useLayoutEffect(() => {
    if (isDevMode) return undefined
    return setupAuthInterceptor(
      (options) => getToken(options),
      onAccountDeleted,
      () => clerk.user?.id ?? null,
    )
  }, [getToken, onAccountDeleted, clerk])

  return children
}

/**
 * Auth provider component that wraps the app with the Clerk context.
 * In dev mode, ClerkProvider is skipped and no authentication is required.
 */
export function AuthProvider({ children }: AuthProviderProps): ReactNode {
  // Called unconditionally (before the dev-mode branch) to satisfy the rules
  // of hooks; only used to wire Clerk's navigation into React Router below.
  const navigate = useNavigate()

  // In dev mode, skip Clerk entirely
  if (isDevMode) {
    return (
      <AuthSeamProvider status={DEV_STATUS} actions={DEV_ACTIONS}>
        <ClosedPageGate>{children}</ClosedPageGate>
      </AuthSeamProvider>
    )
  }

  return (
    <ClerkProvider
      publishableKey={config.clerk.publishableKey}
      appearance={CLERK_APPEARANCE}
      // Route Clerk-driven navigation through React Router so post-login
      // redirects are client-side transitions, not full page loads. A
      // same-location target is a no-op: the expiry dialog pins its post-
      // re-auth redirect to the current URL precisely so nothing moves, and
      // an actual navigate() there would needlessly trip the unsaved-changes
      // blocker. Note: these functions are registered inside clerk-js once at
      // initialization, so changes here need a full page reload, not just HMR.
      // A closed page drops Clerk's navigation: its exit performs the one
      // document load itself.
      routerPush={(to: string) => {
        if (isPageClosed() || isSameLocation(to)) return
        // Replace the landing page: it redirects every signed-in visitor, so
        // leaving it in history makes Back return to the same page.
        if (window.location.pathname === '/') {
          navigate(stripOrigin(to), { replace: true })
        } else {
          navigate(stripOrigin(to))
        }
      }}
      routerReplace={(to: string) => {
        if (!isPageClosed() && !isSameLocation(to)) navigate(stripOrigin(to), { replace: true })
      }}
    >
      <AuthInterceptorSetup>
        <PageOwnerBoundary>
          <AuthSeamProviderProd>{children}</AuthSeamProviderProd>
        </PageOwnerBoundary>
      </AuthInterceptorSetup>
    </ClerkProvider>
  )
}
