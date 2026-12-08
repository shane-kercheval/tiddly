import { queryClient } from '../queryClient'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { clearAllDrafts } from './drafts'
import { clearReadingModeCache } from './readingModeCache'
import { ACCOUNT_DELETED_PATH } from './accountDeletionSignals'

interface AccountDeletedTeardown<T> {
  targetUserId: string | null
  getActiveUserId: () => string | null
  anotherAccountTookOver?: () => boolean
  goToConfirmation: () => T | Promise<T>
  signOut: (options: { redirectUrl: string }) => void | Promise<void>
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

export async function runAccountDeletedTeardown<T>({
  targetUserId, getActiveUserId, anotherAccountTookOver, goToConfirmation, signOut,
}: AccountDeletedTeardown<T>): Promise<{ kind: 'skipped' } | { kind: 'completed'; navigation: T }> {
  const canTearDown = (): boolean => {
    const current = getActiveUserId()
    return !anotherAccountTookOver?.() && (current === null || current === targetUserId)
  }
  if (!canTearDown()) return { kind: 'skipped' }

  const expiry = useSessionExpiryStore.getState()
  const restoreFlags = (): void => useSessionExpiryStore.setState({
    accountDeleted: expiry.accountDeleted,
    deliberateLogout: expiry.deliberateLogout,
  })
  let navigation: T
  try {
    // The editor's navigation blocker reads this flag before it lets the deleted account leave.
    expiry.markAccountDeleted()
    safe('clear-queries', () => queryClient.clear())
    // Keys and drafts are browser-wide, even when several accounts have used this browser.
    safe('clear-byok-keys', () => useAIStore.getState().clearAllKeys())
    safe('clear-drafts', clearAllDrafts)
    safe('clear-reading-mode-cache', clearReadingModeCache)
    safe('reset-session-expiry', expiry.reset)
    expiry.beginDeliberateLogout()
    navigation = await goToConfirmation()
  } catch (error) {
    restoreFlags()
    throw error
  }

  if (anotherAccountTookOver?.()) {
    restoreFlags()
    return { kind: 'skipped' }
  }

  safe('sign-out', () => {
    // The router can finish after another account signs in.
    if (!canTearDown()) return
    void Promise.resolve(signOut({ redirectUrl: ACCOUNT_DELETED_PATH })).catch(
      (error: unknown) => warn('sign-out', error),
    )
  })
  return { kind: 'completed', navigation }
}
