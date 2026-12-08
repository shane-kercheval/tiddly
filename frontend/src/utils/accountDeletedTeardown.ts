import type { NavigateFunction } from 'react-router-dom'
import { queryClient } from '../queryClient'
import { useAIStore } from '../stores/aiStore'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { clearAllDrafts } from './drafts'
import { clearReadingModeCache } from './readingModeCache'

interface AccountDeletedTeardown {
  targetUserId: string | null
  getActiveUserId: () => string | null
  navigate: NavigateFunction
  signOut: (options: { redirectUrl: string }) => void | Promise<void>
}

const ACCOUNT_DELETED_PATH = '/account-deleted'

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
  targetUserId, getActiveUserId, navigate, signOut,
}: AccountDeletedTeardown): Promise<boolean> {
  const canTearDown = (): boolean => {
    const current = getActiveUserId()
    return current === null || current === targetUserId
  }
  if (!canTearDown()) return false

  const expiry = useSessionExpiryStore.getState()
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
    await navigate(ACCOUNT_DELETED_PATH, { replace: true })
  } catch (error) {
    useSessionExpiryStore.setState({
      accountDeleted: expiry.accountDeleted,
      deliberateLogout: expiry.deliberateLogout,
    })
    throw error
  }

  safe('sign-out', () => {
    // The router can finish after another account signs in.
    if (!canTearDown()) return
    void Promise.resolve(signOut({ redirectUrl: ACCOUNT_DELETED_PATH })).catch(
      (error: unknown) => warn('sign-out', error),
    )
  })
  return true
}
