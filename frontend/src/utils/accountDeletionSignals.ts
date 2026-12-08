export const DELETE_ACCOUNT_PATH = '/app/delete-account'
export const ACCOUNT_DELETED_PATH = '/account-deleted'

type Listener<T> = (value: T) => void

function signal<T>(): { subscribe: (listener: Listener<T>) => () => void; publish: Listener<T> } {
  const listeners = new Set<Listener<T>>()
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    publish: (value) => {
      for (const listener of listeners) listener(value)
    },
  }
}

export const accountDeletionEvidence = signal<string>()
export const deletionViewMounted = signal<void>()
