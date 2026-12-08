import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { UserProfile } from '@clerk/clerk-react'
import { isDevMode } from '../../config'
import { usePageTitle } from '../../hooks/usePageTitle'
import { DELETE_ACCOUNT_PATH } from '../../utils/accountDeletionSignals'

export function SettingsAccount(): ReactNode {
  usePageTitle('Settings')

  if (isDevMode) {
    return (
      <p className="pt-3 text-sm text-yellow-700">
        Dev mode: authentication is bypassed, so there is no account to manage.
      </p>
    )
  }

  return (
    <>
      <section className="my-4 rounded-lg border border-gray-200 p-4">
        <h2 className="font-semibold text-gray-900">Delete account</h2>
        <p className="mt-1 text-sm text-gray-600">Permanently delete your Tiddly account and data.</p>
        <Link to={DELETE_ACCOUNT_PATH} className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-red-700 underline">
          Delete account
        </Link>
      </section>
      {/* The wrapper scopes the cl-* overrides in index.css. Negative margins offset Layout's padding. */}
      <div className="clerk-user-profile -mx-4 md:-mx-5 -mb-4">
        <UserProfile routing="hash" />
      </div>
    </>
  )
}
