/**
 * How a closed page is replaced, and the handling of a page the browser keeps
 * in its back/forward cache. The listeners are registered once, when this module
 * loads, so they work while AuthProvider is unmounted. This module is separate
 * from pageSession because the test setup loads that one, and a module the
 * setup loads ignores a test file's mock of `replaceLocation`.
 */
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import {
  closePage,
  coverSetAsidePage,
  getPageSnapshot,
  isSignOutSettled,
  signOutSettled,
  startLeavingPage,
  startPageExit,
  startPageVisit,
  type PageCloseReason,
} from './pageSession'
import { reloadPage, replaceLocation } from './replaceLocation'

/** Neither has a fragment, so the browser loads a new document even from the same path. */
export const CLOSED_PAGE_DESTINATION: Record<PageCloseReason, string | null> = {
  'account-changed': '/app/content',
  'signed-out': '/',
  'set-aside': null,
}

/** At most once per visit: after a restore, the exit and the pageshow handler can both be waiting on sign-out. */
function leave(destination: string): void {
  if (!startLeavingPage()) return
  try {
    replaceLocation(destination)
  } catch (error) {
    // The neutral screen's link still finishes the load.
    console.warn('[page] replacement failed', error instanceof Error ? error.name : 'unknown')
  }
}

/**
 * Replaces a closed page with a new document, once per document. Runs after
 * the closed page's tree has unmounted, so editors have written their drafts
 * and removed their beforeunload listeners. Leaves history.state as it is:
 * React Router keeps its position in the tab's history there.
 */
export function runPageExit(): void {
  const { closedReason } = getPageSnapshot()
  if (closedReason === null || !startPageExit()) return
  useSessionExpiryStore.getState().reset()
  const destination = CLOSED_PAGE_DESTINATION[closedReason]
  if (destination === null) return
  if (closedReason === 'signed-out') {
    void signOutSettled().then(() => leave(destination))
  } else {
    leave(destination)
  }
}

function handlePageHide(event: Event): void {
  // Only a page the browser keeps can come back with its memory; a plain pagehide has no persisted flag.
  if ((event as PageTransitionEvent).persisted !== true) return
  const { ownerId, closedReason } = getPageSnapshot()
  if (ownerId === null || closedReason !== null) return
  // React cannot be relied on to render before the browser freezes the page, so this writes the DOM directly.
  closePage('set-aside')
  coverSetAsidePage(reloadPage)
}

function handlePageShow(event: Event): void {
  const persisted = (event as PageTransitionEvent).persisted === true
  if (persisted) startPageVisit()
  const { closedReason } = getPageSnapshot()
  if (closedReason === 'set-aside') {
    // A reload, not a replacement with the page's own URL: that loads nothing when the URL has a fragment.
    reloadPage()
    return
  }
  const destination = closedReason === null ? null : CLOSED_PAGE_DESTINATION[closedReason]
  if (!persisted || destination === null) return
  if (closedReason === 'signed-out' && !isSignOutSettled()) {
    // Leaving before Clerk finishes can abort its sign-out request and keep the session.
    void signOutSettled().then(() => leave(destination))
  } else {
    leave(destination)
  }
}

window.addEventListener('pagehide', handlePageHide)
window.addEventListener('pageshow', handlePageShow)

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    window.removeEventListener('pagehide', handlePageHide)
    window.removeEventListener('pageshow', handlePageShow)
  })
}
