import type { NavigateFunction } from 'react-router-dom'
import { ACCOUNT_DELETED_PATH, DELETION_UNCONFIRMED_PATH, deletionViewMounted } from './accountDeletionSignals'
import { replaceLocation } from './replaceLocation'

const RESULT_MOUNT_WAIT_MS = 1000
type DeletionView = typeof ACCOUNT_DELETED_PATH | typeof DELETION_UNCONFIRMED_PATH

export async function navigateToDeletionView(
  navigate: NavigateFunction,
  path: DeletionView,
  canNavigate: () => boolean,
): Promise<'mounted' | 'reloading' | 'skipped'> {
  if (!canNavigate()) return 'skipped'

  let mounted!: (value: boolean) => void
  const result = new Promise<boolean>((resolve) => { mounted = resolve })
  const unsubscribe = deletionViewMounted.subscribe((destination) => {
    if (destination === path) mounted(true)
  })
  const timeout = setTimeout(() => mounted(false), RESULT_MOUNT_WAIT_MS)
  try {
    // React Router can resolve a navigation whose destination never commits.
    try {
      const navigation = Promise.resolve(navigate(path, { replace: true }))
      if (await Promise.race([result, navigation.then(() => result)])) return 'mounted'
    } catch {
      // A failed transition still permits a document navigation.
    }

    if (!canNavigate()) return 'skipped'
    replaceLocation(path)
    return 'reloading'
  } finally {
    clearTimeout(timeout)
    unsubscribe()
  }
}
