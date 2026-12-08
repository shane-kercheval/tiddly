import { useEffect, useRef, type ReactNode } from 'react'
import { AppleRevocationInstructions } from '../components/AppleRevocationInstructions'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { usePageTitle } from '../hooks/usePageTitle'
import { ACCOUNT_DELETED_PATH, deletionViewMounted } from '../utils/accountDeletionSignals'

export function AccountDeleted(): ReactNode {
  usePageTitle('Account deleted')
  const heading = useRef<HTMLHeadingElement>(null)
  const clearAccountDeleted = useSessionExpiryStore((state) => state.clearAccountDeleted)
  const finishDeletion = useSessionExpiryStore((state) => state.finishDeletion)
  useEffect(() => {
    clearAccountDeleted()
    finishDeletion()
    heading.current?.focus()
    deletionViewMounted.publish(ACCOUNT_DELETED_PATH)
  }, [clearAccountDeleted, finishDeletion])

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="w-full max-w-md rounded-lg border border-gray-200 bg-white p-8 text-center">
        <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-gray-900">Account deleted</h1>
        <p className="mt-3 text-gray-600">
          Your Tiddly account has been deleted.
        </p>
        <div className="mt-6 text-left">
          <AppleRevocationInstructions />
        </div>
        {/* A full reload (not an SPA link) so that if sign-out failed and the
            client is briefly still authenticated, the homepage gets a clean
            re-init and Clerk re-detects the deleted session. */}
        <a
          href="/"
          className="mt-6 inline-block rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800"
        >
          Return to homepage
        </a>
      </div>
    </div>
  )
}
