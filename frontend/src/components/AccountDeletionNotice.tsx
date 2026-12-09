import { useEffect, useRef, type ReactNode } from 'react'
import { ACCOUNT_DELETED_PATH } from '../utils/accountDeletionSignals'

const TITLE = 'Account deleted'

export function AccountDeletionNotice({ leaving }: { leaving: boolean }): ReactNode {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (leaving) return
    heading.current?.focus()
    const previousTitle = document.title
    document.title = `${TITLE} - Tiddly`
    return () => { document.title = previousTitle }
  }, [leaving])

  return (
    <main className="mx-auto max-w-xl space-y-3 px-4 py-6 text-sm text-gray-700">
      <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-gray-900">{TITLE}</h1>
      <p>Your Tiddly account has been deleted.</p>
      <a className="inline-flex min-h-11 items-center font-medium text-blue-800 underline" href={ACCOUNT_DELETED_PATH}>
        Open the confirmation page
      </a>
    </main>
  )
}
