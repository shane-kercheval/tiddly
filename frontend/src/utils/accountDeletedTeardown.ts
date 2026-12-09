import { queryClient } from '../queryClient'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { clearAllDrafts } from './drafts'
import { clearReadingModeCache } from './readingModeCache'
import { ACCOUNT_DELETED_PATH } from './accountDeletionSignals'
import { isPageClosed } from './pageSession'
import { replaceLocation } from './replaceLocation'

export interface AccountDeletionClerk {
  user: { id: string } | null | undefined
  addListener: (listener: (resources: { user?: { id: string } | null }) => void) => () => void
}

interface AccountDeletedTeardown {
  targetUserId: string | null
  clerk: AccountDeletionClerk
  anotherAccountTookOver?: () => boolean
}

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

export function runAccountDeletedTeardown({
  targetUserId, clerk, anotherAccountTookOver,
}: AccountDeletedTeardown): boolean {
  const isOtherAccount = (user: { id: string } | null | undefined): boolean =>
    user != null && user.id !== targetUserId
  let abandoned = false
  // A closed page already has its destination, and /account-deleted would tell whoever lands there that their account was deleted.
  const canTearDown = (): boolean =>
    !abandoned && !isPageClosed() && !anotherAccountTookOver?.() && !isOtherAccount(clerk.user)
  if (!canTearDown()) return false

  const expiry = useSessionExpiryStore.getState()
  let confirmation = { leaving: true }
  let unsubscribe: (() => void) | undefined
  function stopObserving(): void {
    window.removeEventListener('pagehide', abandon)
    safe('unsubscribe', () => unsubscribe?.())
    unsubscribe = undefined
  }
  function abandon(): void {
    abandoned = true
    if (useSessionExpiryStore.getState().deletionConfirmation === confirmation) {
      useSessionExpiryStore.setState({ deletionConfirmation: null })
    }
    stopObserving()
  }
  // The old document can survive replace(), and Clerk can switch identities before it unloads.
  safe('observe-account', () => {
    unsubscribe = clerk.addListener(({ user }) => {
      if (isOtherAccount(user) || !canTearDown()) abandon()
    })
  })
  if (!canTearDown()) {
    stopObserving()
    return false
  }
  window.addEventListener('pagehide', abandon, { once: true })

  safe('clear-queries', () => queryClient.clear())
  // Keys and drafts are browser-wide, even when several accounts have used this browser.
  safe('clear-byok-keys', () => useAIStore.getState().clearAllKeys())
  safe('clear-drafts', clearAllDrafts)
  safe('clear-reading-mode-cache', clearReadingModeCache)
  safe('reset-session-expiry', expiry.reset)

  if (!canTearDown()) {
    abandon()
    return false
  }

  useSessionExpiryStore.setState({ deletionConfirmation: confirmation })
  if (!canTearDown()) {
    abandon()
    return false
  }
  try {
    replaceLocation(ACCOUNT_DELETED_PATH)
  } catch (error) {
    warn('replace-location', error)
    if (!canTearDown()) {
      abandon()
      return false
    }
    confirmation = { ...confirmation, leaving: false }
    useSessionExpiryStore.setState({ deletionConfirmation: confirmation })
  }
  return true
}
