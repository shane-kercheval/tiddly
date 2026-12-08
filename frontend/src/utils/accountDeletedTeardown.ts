import { queryClient } from '../queryClient'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { clearAllDrafts } from './drafts'
import { clearReadingModeCache } from './readingModeCache'
import { ACCOUNT_DELETED_PATH } from './accountDeletionSignals'
import { replaceLocation } from './replaceLocation'

export interface AccountDeletionClerk {
  user: { id: string } | null | undefined
  addListener: (listener: (resources: { user?: { id: string } | null }) => void) => () => void
  signOut: (onSignOut: () => void) => Promise<void>
}

interface AccountDeletedTeardown {
  targetUserId: string | null
  clerk: AccountDeletionClerk
  anotherAccountTookOver?: () => boolean
}

const SIGN_OUT_WAIT_MS = 2000

function warn(label: string, error: unknown): void {
  console.warn(`[account-deletion] teardown step "${label}" failed`, error instanceof Error ? error.name : 'unknown')
}

function safe(label: string, action: () => void): void {
  try {
    action()
  } catch (error) {
    warn(label, error)
  }
}

export async function runAccountDeletedTeardown({
  targetUserId, clerk, anotherAccountTookOver,
}: AccountDeletedTeardown): Promise<'skipped' | 'completed' | 'replacement-failed'> {
  const isOtherAccount = (user: { id: string } | null | undefined): boolean =>
    user != null && user.id !== targetUserId
  let tookOver = false
  const canTearDown = (): boolean =>
    !tookOver && !anotherAccountTookOver?.() && !isOtherAccount(clerk.user)
  if (!canTearDown()) return 'skipped'

  const expiry = useSessionExpiryStore.getState()
  let confirmation = { userId: targetUserId, leaving: false }
  let unsubscribe: (() => void) | undefined
  let signOutTimer: ReturnType<typeof setTimeout> | undefined
  let stopWaitingForSignOut: (() => void) | undefined
  function stopObserving(): void {
    window.removeEventListener('pagehide', abandon)
    safe('unsubscribe', () => unsubscribe?.())
    unsubscribe = undefined
  }
  function abandon(): void {
    if (useSessionExpiryStore.getState().deletionConfirmation === confirmation) {
      useSessionExpiryStore.setState({
        deletionConfirmation: null, accountDeleted: false, deliberateLogout: false,
      })
    }
    stopObserving()
  }
  // The old document can survive replace(), and Clerk can switch identities before it unloads.
  safe('observe-account', () => {
    unsubscribe = clerk.addListener(({ user }) => {
      if (isOtherAccount(user) || !canTearDown()) {
        tookOver = true
        abandon()
        stopWaitingForSignOut?.()
      }
    })
  })
  if (!canTearDown()) {
    stopObserving()
    return 'skipped'
  }
  window.addEventListener('pagehide', abandon, { once: true })

  useSessionExpiryStore.setState({ deletionConfirmation: confirmation, accountDeleted: true })
  safe('clear-queries', () => queryClient.clear())
  // Keys and drafts are browser-wide, even when several accounts have used this browser.
  safe('clear-byok-keys', () => useAIStore.getState().clearAllKeys())
  safe('clear-drafts', clearAllDrafts)
  safe('clear-reading-mode-cache', clearReadingModeCache)
  safe('reset-session-expiry', expiry.reset)

  // Clerk uses its default redirect without a callback, even if our wait has timed out.
  try {
    if (canTearDown()) {
      await Promise.race([
        clerk.signOut(() => {}).catch((error: unknown) => warn('sign-out', error)),
        new Promise<void>((resolve) => {
          stopWaitingForSignOut = resolve
          signOutTimer = setTimeout(resolve, SIGN_OUT_WAIT_MS)
        }),
      ])
    }
  } catch (error) {
    warn('sign-out', error)
  } finally {
    clearTimeout(signOutTimer)
    stopWaitingForSignOut = undefined
  }

  if (!canTearDown()) {
    abandon()
    return 'skipped'
  }

  function publishResult(leaving: boolean): void {
    confirmation = { userId: targetUserId, leaving }
    useSessionExpiryStore.setState({
      deletionConfirmation: confirmation, accountDeleted: false, deliberateLogout: false,
    })
  }
  publishResult(true)
  if (!canTearDown()) {
    abandon()
    return 'skipped'
  }
  try {
    replaceLocation(ACCOUNT_DELETED_PATH)
    return 'completed'
  } catch (error) {
    warn('replace-location', error)
    if (!canTearDown()) {
      abandon()
      return 'skipped'
    }
    publishResult(false)
    return 'replacement-failed'
  }
}
