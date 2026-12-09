/**
 * Lives apart from pageSession because the test setup loads pageSession and
 * must not load the AI store.
 */
import { useAIStore } from '../stores/aiStore'
import { getPageOwnerId, isPageClosed, recordPageOwner } from './pageSession'
import { claimUnownedStorage } from './unownedStorageClaim'

/**
 * Prepares account storage and records `userId` as the page owner. Runs before
 * anything renders for the account, because an editor reads its stored draft
 * on its first render. Does nothing once the page has an owner or is closed,
 * which covers a second run under StrictMode. The store is not reset here: a
 * reset after the owner is recorded would be written over the stored key.
 */
export function preparePageOwner(userId: string, claimUnowned: boolean): void {
  if (getPageOwnerId() !== null || isPageClosed()) return
  if (claimUnowned) claimUnownedStorage(userId)
  recordPageOwner(userId)
  void useAIStore.persist.rehydrate()
}
