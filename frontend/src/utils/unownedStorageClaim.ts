/**
 * Gives the drafts and AI configuration stored before entries were kept per
 * account to one account per browser: the first that records a page owner.
 * The marker is written before anything moves, so an account that signs in
 * after an interrupted claim takes nothing, and the claimant's next load moves
 * what is left.
 */
import {
  AI_CONFIG_STORAGE_NAME,
  defaultConfigs,
  hasKeyOrModel,
  isPlainObject,
  isWellFormedUseCaseConfigs,
  normalizeUseCaseConfigs,
  serializeAIConfig,
} from '../stores/aiStore'
import {
  CLAIM_MARKER_KEY,
  UNOWNED_AI_CONFIG_KEY,
  UNOWNED_DRAFT_PREFIX,
  accountKeyFor,
  listStorageKeys,
} from './accountStorage'

/** What to store under the account's key for an unowned AI configuration, or null to store nothing. */
function aiConfigToStore(unowned: string, accountHasConfig: boolean): string | null {
  let map: unknown
  try {
    map = (JSON.parse(unowned) as { state?: { useCaseConfigs?: unknown } } | null)?.state?.useCaseConfigs
  } catch {
    return null
  }
  if (!isPlainObject(map)) return null
  const normalized = normalizeUseCaseConfigs(map)
  if (!hasKeyOrModel(normalized)) {
    // What the old code writes when a key is cleared, and when any account is
    // deleted; a cleared key must not stay stored for the account.
    return isWellFormedUseCaseConfigs(map) ? serializeAIConfig(defaultConfigs()) : null
  }
  // The stored value carries no time, so a configuration the account already
  // has is kept over one that may be older.
  return accountHasConfig ? null : serializeAIConfig(normalized)
}

function readableSavedAt(value: string | null): number | null {
  if (value === null) return null
  try {
    const savedAt: unknown = (JSON.parse(value) as { savedAt?: unknown } | null)?.savedAt
    return typeof savedAt === 'number' && Number.isFinite(savedAt) ? savedAt : null
  } catch {
    return null
  }
}

/** Whether the unowned draft replaces the account's, which wins unless the unowned one is readably later. */
function unownedDraftWins(unowned: string, account: string | null): boolean {
  if (account === null) return true
  const unownedAt = readableSavedAt(unowned)
  if (unownedAt === null) return false
  const accountAt = readableSavedAt(account)
  return accountAt === null || unownedAt > accountAt
}

/** Stores `decide`'s value under `accountKey`, then removes `oldKey` only if that write succeeded. */
function moveEntry(oldKey: string, accountKey: string, decide: (unowned: string, account: string | null) => string | null): void {
  try {
    const unowned = localStorage.getItem(oldKey)
    if (unowned === null) return
    const value = decide(unowned, localStorage.getItem(accountKey))
    if (value !== null) localStorage.setItem(accountKey, value)
    localStorage.removeItem(oldKey)
  } catch {
    // Full or blocked: the entry stays at its old key for this account's next load.
  }
}

/**
 * Runs for the user ID that is about to become the page owner. Moves nothing
 * unless that account is the claimant, and never throws.
 */
export function claimUnownedStorage(userId: string): void {
  try {
    const marker = localStorage.getItem(CLAIM_MARKER_KEY)
    if (marker === null) localStorage.setItem(CLAIM_MARKER_KEY, userId)
    else if (marker !== userId) return
  } catch {
    return
  }

  // The AI configuration first, because it holds a credential.
  moveEntry(UNOWNED_AI_CONFIG_KEY, accountKeyFor(userId, AI_CONFIG_STORAGE_NAME), (unowned, account) =>
    aiConfigToStore(unowned, account !== null))

  let draftKeys: string[]
  try {
    draftKeys = listStorageKeys((key) => key.startsWith(UNOWNED_DRAFT_PREFIX))
  } catch {
    return
  }
  for (const oldKey of draftKeys) {
    const base = `draft:${oldKey.slice(UNOWNED_DRAFT_PREFIX.length)}`
    moveEntry(oldKey, accountKeyFor(userId, base), (unowned, account) =>
      unownedDraftWins(unowned, account) ? unowned : null)
  }
}
