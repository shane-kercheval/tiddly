import type { ReactNode } from 'react'
import { ACCOUNT_DELETED_PATH } from '../utils/accountDeletionSignals'

export function AccountDeletionNotice({ showLink }: { showLink: boolean }): ReactNode {
  return (
    <section className="space-y-3 text-sm text-gray-700">
      <p role="status">Your Tiddly account has been deleted.</p>
      {showLink && (
        <a className="inline-flex min-h-11 items-center font-medium text-blue-800 underline" href={ACCOUNT_DELETED_PATH}>
          Open the confirmation page
        </a>
      )}
    </section>
  )
}
