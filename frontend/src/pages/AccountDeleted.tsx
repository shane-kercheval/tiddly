import { useEffect, useRef, type ReactNode } from 'react'
import { AppleRevocationInstructions } from '../components/AppleRevocationInstructions'
import { usePageTitle } from '../hooks/usePageTitle'

export function AccountDeleted(): ReactNode {
  usePageTitle('Account deleted')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [])

  return (
    <main className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="w-full max-w-md rounded-lg border border-gray-200 bg-white p-8 text-center">
        <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-gray-900">Account deleted</h1>
        <p className="mt-3 text-gray-600">
          Your Tiddly account has been deleted.
        </p>
        <p className="mt-3 text-gray-600">
          If you use the Tiddly iOS app, return to it and tap Clear this phone and sign out.
        </p>
        <div className="mt-6 text-left">
          <AppleRevocationInstructions />
        </div>
        {/* A full reload lets Clerk recheck the session before the homepage decides where to send the user. */}
        <a
          href="/"
          className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-gray-900 px-4 text-sm font-medium text-white hover:bg-gray-800"
        >
          Return to homepage
        </a>
      </div>
    </main>
  )
}
