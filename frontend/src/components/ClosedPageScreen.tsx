import { useEffect, useState, type ReactNode } from 'react'
import { CLOSED_PAGE_DESTINATION, runPageExit } from '../utils/pageLifecycle'
import { CLOSED_PAGE_COPY, usePageClosedReason, useSignOutSettled, type PageCloseReason } from '../utils/pageSession'
import { reloadPage } from '../utils/replaceLocation'

const SIGN_OUT_CONFIRM_TIMEOUT_MS = 10_000
const SIGN_OUT_UNCONFIRMED_COPY = {
  message: 'Sign-out is taking longer than expected and has not been confirmed. '
    + 'You may still be signed in on this browser.',
  action: 'Leave anyway',
}

/**
 * The screen a closed page shows, with no account data, until the new page
 * loads. Starts the exit from a passive effect, which React runs after the
 * passive cleanups of the tree it replaced.
 */
export function ClosedPageScreen({ reason }: { reason: PageCloseReason }): ReactNode {
  useEffect(() => {
    runPageExit()
  }, [])

  // Leaving before Clerk finishes can abort its sign-out request and keep the session, so no link until then.
  const signOutSettled = useSignOutSettled()
  const waitingForSignOut = reason === 'signed-out' && !signOutSettled
  const [signOutUnconfirmed, setSignOutUnconfirmed] = useState(false)
  useEffect(() => {
    if (!waitingForSignOut) return
    const timer = setTimeout(() => setSignOutUnconfirmed(true), SIGN_OUT_CONFIRM_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [waitingForSignOut])

  const { message, action } = CLOSED_PAGE_COPY[reason]
  const destination = CLOSED_PAGE_DESTINATION[reason]
  const linkClass = 'text-sm font-medium text-gray-900 underline'
  return (
    <div role="status" className="flex min-h-screen flex-col items-center justify-center gap-3 p-4 text-center">
      <p className="text-sm text-gray-600">{message}</p>
      {destination === null ? (
        <button type="button" className="btn-secondary" onClick={reloadPage}>{action}</button>
      ) : !waitingForSignOut ? (
        // A plain link loads a new document if the browser did not navigate.
        <a href={destination} className={linkClass}>{action}</a>
      ) : signOutUnconfirmed ? (
        <>
          <p className="max-w-md text-sm text-gray-600">{SIGN_OUT_UNCONFIRMED_COPY.message}</p>
          <a href={destination} className={linkClass}>{SIGN_OUT_UNCONFIRMED_COPY.action}</a>
        </>
      ) : null}
    </div>
  )
}

/** Renders the neutral screen in place of `children` on a closed page. */
export function ClosedPageGate({ children }: { children: ReactNode }): ReactNode {
  const closedReason = usePageClosedReason()
  return closedReason === null ? children : <ClosedPageScreen reason={closedReason} />
}
