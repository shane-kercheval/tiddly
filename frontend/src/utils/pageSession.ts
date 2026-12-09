/**
 * The state of the loaded document: which account owns it and whether it has
 * closed. It lives at module level so it lasts as long as the document, because
 * AuthProvider can unmount and mount again in one document after a route error.
 *
 * The test setup loads this module before any test file's mocks apply, so it
 * must not import `config` or anything a test mocks.
 */
import { useSyncExternalStore } from 'react'
import { BASE_TITLE } from '../hooks/usePageTitle'

export type PageCloseReason = 'account-changed' | 'signed-out' | 'set-aside'

export interface PageSnapshot {
  ownerId: string | null
  ownerEmail: string | null
  closedReason: PageCloseReason | null
}

export interface PageOwner {
  userId: string | null
  email: string | null
}

export const PAGE_SET_ASIDE_ATTRIBUTE = 'data-page-set-aside'
export const PAGE_COVER_ATTRIBUTE = 'data-page-cover'

export const CLOSED_PAGE_COPY: Record<PageCloseReason, { message: string; action: string }> = {
  'account-changed': { message: 'Switching accounts...', action: 'Continue to Tiddly' },
  'signed-out': { message: 'Signing out...', action: 'Go to the home page' },
  'set-aside': { message: 'Reloading...', action: 'Reload Tiddly' },
}

const FRESH_PAGE: PageSnapshot = { ownerId: null, ownerEmail: null, closedReason: null }

let snapshot: PageSnapshot = FRESH_PAGE
let owner: PageOwner = { userId: null, email: null }
let exitStarted = false
let leftThisVisit = false
let signingOut: Promise<void> | null = null
let signOutPending = false
const listeners = new Set<() => void>()
const closeListeners = new Set<() => void>()

function notify(): void {
  for (const listener of [...listeners]) listener()
}

function update(next: Partial<PageSnapshot>): void {
  snapshot = { ...snapshot, ...next }
  if (snapshot.ownerId !== owner.userId || snapshot.ownerEmail !== owner.email) {
    owner = { userId: snapshot.ownerId, email: snapshot.ownerEmail }
  }
  notify()
}

export function getPageSnapshot(): PageSnapshot {
  return snapshot
}

export function subscribePage(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getPageOwnerId(): string | null {
  return snapshot.ownerId
}

export function isPageClosed(): boolean {
  return snapshot.closedReason !== null
}

/** The page owner in dev mode, which has no Clerk user. */
export const DEV_USER_ID = 'dev-user'

/** The first account that signs in owns the page for the life of the document. */
export function recordPageOwner(userId: string): void {
  if (snapshot.ownerId !== null || snapshot.closedReason !== null) return
  update({ ownerId: userId })
}

export function setPageOwnerEmail(email: string | null): void {
  if (snapshot.ownerId === null || email === null || email === snapshot.ownerEmail) return
  update({ ownerEmail: email })
}

/**
 * Closing is permanent. Close listeners run synchronously, before the caller
 * continues, so an editor writes its draft while it is still mounted.
 */
export function closePage(reason: PageCloseReason): void {
  if (snapshot.closedReason !== null) return
  snapshot = { ...snapshot, closedReason: reason }
  document.title = BASE_TITLE
  for (const listener of [...closeListeners]) {
    try {
      listener()
    } catch (error) {
      console.warn('[page] close listener failed', error instanceof Error ? error.name : 'unknown')
    }
  }
  update({})
}

export function onPageClose(listener: () => void): () => void {
  closeListeners.add(listener)
  return () => { closeListeners.delete(listener) }
}

/** True the first time only: the exit runs once per document, also under StrictMode. */
export function startPageExit(): boolean {
  if (exitStarted) return false
  exitStarted = true
  return true
}

/**
 * True the first time in each visit: a page the browser restores from its
 * back/forward cache starts a new visit, and has to leave again.
 */
export function startLeavingPage(): boolean {
  if (leftThisVisit) return false
  leftThisVisit = true
  return true
}

export function startPageVisit(): void {
  leftThisVisit = false
}

export function trackSignOut(signOut: () => Promise<unknown>): void {
  let pending: Promise<unknown>
  try {
    pending = signOut()
  } catch (error) {
    pending = Promise.reject(error)
  }
  const settled = pending.then(() => undefined, () => undefined)
  signingOut = settled
  signOutPending = true
  notify()
  void settled.then(() => {
    if (signingOut !== settled) return
    signOutPending = false
    notify()
  })
}

/** Settles when the tracked sign-out has finished, whether it succeeded or not. */
export function signOutSettled(): Promise<void> {
  return signingOut ?? Promise.resolve()
}

/** True when no sign-out is in progress, including when none was started. */
export function isSignOutSettled(): boolean {
  return !signOutPending
}

/**
 * Hides everything in `body` except one static element, through a CSS rule in
 * index.css, so an element added after the browser set the page aside is hidden too.
 */
export function coverSetAsidePage(onReload: () => void): void {
  document.documentElement.setAttribute(PAGE_SET_ASIDE_ATTRIBUTE, '')
  if (document.querySelector(`[${PAGE_COVER_ATTRIBUTE}]`)) return
  const { message, action } = CLOSED_PAGE_COPY['set-aside']
  const cover = document.createElement('div')
  cover.setAttribute(PAGE_COVER_ATTRIBUTE, '')
  cover.setAttribute('role', 'status')
  cover.className = 'flex min-h-screen flex-col items-center justify-center gap-3 p-4 text-center'
  const text = document.createElement('p')
  text.className = 'text-sm text-gray-600'
  text.textContent = message
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'btn-secondary'
  button.textContent = action
  button.addEventListener('click', onReload)
  cover.append(text, button)
  document.body.append(cover)
}

export function usePageOwner(): PageOwner {
  return useSyncExternalStore(subscribePage, () => owner)
}

export function usePageClosedReason(): PageCloseReason | null {
  return useSyncExternalStore(subscribePage, () => snapshot.closedReason)
}

export function useSignOutSettled(): boolean {
  return useSyncExternalStore(subscribePage, isSignOutSettled)
}

export function resetPageForTests(): void {
  snapshot = FRESH_PAGE
  owner = { userId: null, email: null }
  exitStarted = false
  leftThisVisit = false
  signingOut = null
  signOutPending = false
  closeListeners.clear()
  document.documentElement.removeAttribute(PAGE_SET_ASIDE_ATTRIBUTE)
  for (const cover of document.querySelectorAll(`[${PAGE_COVER_ATTRIBUTE}]`)) cover.remove()
  for (const listener of [...listeners]) listener()
}

export function setPageOwnerForTests(userId: string | null, email: string | null = null): void {
  update({ ownerId: userId, ownerEmail: email })
}
