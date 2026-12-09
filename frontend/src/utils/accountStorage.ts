/**
 * The localStorage entries that hold one account's data: drafts and the AI
 * configuration. Each is stored under `tiddly:u:<userId>:<base>`, for the page
 * owner, so another account on the same browser never reads them. A page with
 * no owner has no key, so it reads and writes nothing.
 *
 * Every function catches the errors localStorage throws when it is full or
 * blocked. The test setup loads pageSession, which this imports, so this module
 * must not import `config` either.
 */
import { getPageOwnerId } from './pageSession'

const ACCOUNT_PREFIX = 'tiddly:u:'

/** Draft keys from before entries were stored per account, e.g. `tiddly:draft:note:new`. */
export const UNOWNED_DRAFT_PREFIX = 'tiddly:draft:'
/** The AI configuration's key from before entries were stored per account. */
export const UNOWNED_AI_CONFIG_KEY = 'ai-config'
/**
 * Holds the user ID of the one account that receives this browser's unowned
 * entries. Never removed: removing it would give them to the next account.
 */
export const CLAIM_MARKER_KEY = 'tiddly:unowned-storage-claimed'

export function accountKeyFor(userId: string, base: string): string {
  return `${ACCOUNT_PREFIX}${userId}:${base}`
}

/** The page owner's key for `base`, or null on a page with no owner. */
export function accountKey(base: string): string | null {
  const owner = getPageOwnerId()
  return owner === null ? null : accountKeyFor(owner, base)
}

export function readAccountEntry(base: string): string | null {
  const key = accountKey(base)
  if (key === null) return null
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeAccountEntry(base: string, value: string): void {
  const key = accountKey(base)
  if (key === null) return
  try {
    localStorage.setItem(key, value)
  } catch {
    // Full or blocked: the entry stays as it was.
  }
}

export function removeAccountEntry(base: string): void {
  const key = accountKey(base)
  if (key === null) return
  try {
    localStorage.removeItem(key)
  } catch {
    // Blocked: nothing to remove.
  }
}

/** Collects first, because a removal changes which key an index names. */
export function listStorageKeys(matches: (key: string) => boolean): string[] {
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key !== null && matches(key)) keys.push(key)
  }
  return keys
}

/**
 * Removes every entry of `userId`, and, when that account is the claimant, the
 * unowned drafts and AI configuration. Keeps the marker and the shared
 * preferences. Takes the account as an argument rather than reading the page
 * owner, so a caller can remove the entries of an account it has verified as
 * deleted from any page. Never throws.
 */
export function removeAccountEntries(userId: string): void {
  try {
    const prefix = accountKeyFor(userId, '')
    const isClaimant = localStorage.getItem(CLAIM_MARKER_KEY) === userId
    const keys = listStorageKeys((key) =>
      key.startsWith(prefix) ||
      (isClaimant && (key.startsWith(UNOWNED_DRAFT_PREFIX) || key === UNOWNED_AI_CONFIG_KEY)))
    for (const key of keys) {
      try {
        localStorage.removeItem(key)
      } catch {
        // One blocked removal does not stop the rest.
      }
    }
  } catch {
    // Storage unavailable: nothing can be removed.
  }
}
