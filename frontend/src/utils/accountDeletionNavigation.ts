import type { NavigateFunction } from 'react-router-dom'
import { ACCOUNT_DELETED_PATH, deletionViewMounted } from './accountDeletionSignals'
import { replaceLocation } from './replaceLocation'

const RESULT_MOUNT_WAIT_MS = 1000

export async function navigateToDeletionConfirmation(
  navigate: NavigateFunction,
  canNavigate: () => boolean,
): Promise<'mounted' | 'reloading' | 'skipped'> {
  if (!canNavigate()) return 'skipped'

  let mounted!: (value: boolean) => void
  const result = new Promise<boolean>((resolve) => { mounted = resolve })
  const unsubscribe = deletionViewMounted.subscribe(() => mounted(true))
  const timeout = setTimeout(() => mounted(false), RESULT_MOUNT_WAIT_MS)
  try {
    // React Router can resolve a navigation whose destination never commits.
    try {
      const navigation = Promise.resolve(navigate(ACCOUNT_DELETED_PATH, { replace: true }))
      if (await Promise.race([result, navigation.then(() => result)])) return 'mounted'
    } catch {
      // A failed transition still permits a document navigation.
    }

    if (!canNavigate()) return 'skipped'
    try {
      replaceLocation(ACCOUNT_DELETED_PATH)
    } catch {
      // The source page offers a plain link if the browser cannot start the replacement.
    }
    return 'reloading'
  } finally {
    clearTimeout(timeout)
    unsubscribe()
  }
}
