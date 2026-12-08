// Keep failed requests and in-memory editor state until re-authentication.
import { create } from 'zustand'

interface PendingRequest {
  retry: () => Promise<unknown>
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
  /** The original 401 error, surfaced to the caller if the store is reset (logout). */
  originalError: unknown
}

interface SessionExpiryState {
  /** True from the first expired-session 401 until a successful re-auth. */
  expired: boolean
  /**
   * True between a deliberate logout starting and the next sign-in. Lets
   * ProtectedRoute distinguish "user logged out" (navigate away, correct)
   * from "session died mid-use" (stay mounted, raise the dialog).
   */
  deliberateLogout: boolean
  /** True while confirmed deletion clears local data and signs out. */
  accountDeleted: boolean
  /** The source document may survive a terminal navigation, so keep its result scoped to the deleted account. */
  deletionConfirmation: { userId: string | null; leaving: boolean } | null
  /** Keeps the Delete account page mounted through sign-out for the deleting sender only. */
  deletionPending: boolean
  /** Keep the sender after confirmed deletion to reject late 401s. Otherwise clear it when the attempt ends. */
  deletingUserId: string | null
  pending: PendingRequest[]
}

interface SessionExpiryActions {
  /**
   * Park a failed request until re-auth. Returns a promise that settles with
   * the retried request's outcome (or rejects with the original error if the
   * store is reset by a deliberate logout).
   */
  parkRequest: <T>(retry: () => Promise<T>, originalError: unknown, senderUserId?: string | null) => Promise<T>
  beginDeletion: (userId: string) => void
  finishDeletion: () => void
  cancelDeletion: () => void
  /**
   * Raise the expiry dialog with nothing parked — used when the *client*
   * discovers the dead session (Clerk's background refresh flips signed-out)
   * before any API call gets a 401.
   */
  markExpired: () => void
  markAccountDeleted: () => void
  clearAccountDeleted: () => void
  /** Called by the seam's logout() before signOut, so ProtectedRoute lets the navigation happen. */
  beginDeliberateLogout: () => void
  /** Cleared on the next successful sign-in. */
  clearDeliberateLogout: () => void
  /** Called when re-auth succeeds: retry everything parked, in order. */
  resumeAll: () => void
  /** Teardown still needs its sender guard while it rejects parked requests. */
  reset: () => void
}

type SessionExpiryStore = SessionExpiryState & SessionExpiryActions

export const useSessionExpiryStore = create<SessionExpiryStore>((set, get) => ({
  expired: false,
  deliberateLogout: false,
  accountDeleted: false,
  deletionConfirmation: null,
  deletionPending: false,
  deletingUserId: null,
  pending: [],

  beginDeletion: (userId) => {
    set({ deletionPending: true, deletingUserId: userId })
  },

  finishDeletion: () => {
    set({ deletionPending: false })
  },

  cancelDeletion: () => {
    set({ deletionPending: false, deletingUserId: null })
  },

  markExpired: () => {
    set({ expired: true })
  },

  markAccountDeleted: () => {
    set({ accountDeleted: true })
  },

  clearAccountDeleted: () => {
    set({ accountDeleted: false })
  },

  beginDeliberateLogout: () => {
    set({ deliberateLogout: true })
  },

  clearDeliberateLogout: () => {
    set({ deliberateLogout: false })
  },

  parkRequest: <T,>(
    retry: () => Promise<T>, originalError: unknown, senderUserId?: string | null,
  ): Promise<T> => {
    if (senderUserId != null && senderUserId === get().deletingUserId) {
      return Promise.reject(originalError)
    }
    return new Promise<T>((resolve, reject) => {
      set((state) => ({
        expired: true,
        pending: [
          ...state.pending,
          {
            retry,
            resolve: resolve as (value: unknown) => void,
            reject,
            originalError,
          },
        ],
      }))
    })
  },

  resumeAll: () => {
    const { pending } = get()
    set({ expired: false, pending: [] })
    for (const request of pending) {
      request.retry().then(request.resolve, request.reject)
    }
  },

  reset: () => {
    const { pending } = get()
    set({ expired: false, pending: [] })
    for (const request of pending) {
      request.reject(request.originalError)
    }
  },
}))

export function isLeavingDeletedAccount(): boolean {
  const { accountDeleted, deletionConfirmation } = useSessionExpiryStore.getState()
  // Native navigation can dispatch beforeunload after location.replace() returns.
  return accountDeleted || deletionConfirmation?.leaving === true
}
