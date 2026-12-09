import { queryClient } from '../queryClient'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { removeAccountEntries } from './accountStorage'
import { clearReadingModeCache } from './readingModeCache'
import { ACCOUNT_DELETED_PATH } from './accountDeletionSignals'
import { getPageOwnerId, isPageClosed } from './pageSession'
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
}: AccountDeletedTeardown): void {
  const isOtherAccount = (user: { id: string } | null | undefined): boolean =>
    user != null && user.id !== targetUserId
  let abandoned = false
  // A closed page already has its destination, and /account-deleted would tell whoever lands there that their account was deleted.
  const canTearDown = (): boolean =>
    !abandoned && !isPageClosed() && !anotherAccountTookOver?.() && !isOtherAccount(clerk.user)
  if (!canTearDown()) return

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
    return
  }
  window.addEventListener('pagehide', abandon, { once: true })

  safe('clear-queries', () => queryClient.clear())
  if (targetUserId !== null) {
    // The store holds the page owner's configuration and its reset writes under the owner's key, so it runs only for the
    // owner's deletion, and before the removal, which it would otherwise undo.
    if (getPageOwnerId() === targetUserId) safe('clear-byok-keys', () => useAIStore.getState().clearAllKeys())
    safe('remove-account-entries', () => removeAccountEntries(targetUserId))
  }
  // Shared between accounts, and removed whole on every deletion.
  safe('clear-reading-mode-cache', clearReadingModeCache)
  safe('reset-session-expiry', expiry.reset)

  if (!canTearDown()) {
    abandon()
    return
  }

  useSessionExpiryStore.setState({ deletionConfirmation: confirmation })
  if (!canTearDown()) {
    abandon()
    return
  }
  try {
    replaceLocation(ACCOUNT_DELETED_PATH)
  } catch (error) {
    warn('replace-location', error)
    if (!canTearDown()) {
      abandon()
      return
    }
    confirmation = { ...confirmation, leaving: false }
    useSessionExpiryStore.setState({ deletionConfirmation: confirmation })
  }
}
