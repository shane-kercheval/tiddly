import { isClerkAPIResponseError, isReverificationCancelledError } from '@clerk/clerk-react/errors'
import { isValidBrowserOnline } from '@clerk/shared/browser'
import { create } from 'zustand'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runAccountDeletedTeardown, type AccountDeletionClerk } from './accountDeletedTeardown'
import { accountDeletionEvidence } from './accountDeletionSignals'

interface DeletionTarget {
  id: string
  delete: () => Promise<void>
}

interface DeletionClerk extends AccountDeletionClerk {
  client?: { signedInSessions: { user?: { id: string } | null }[] } | null
  session?: { id: string } | null
}

type DeletionOutcome =
  | { kind: 'deleted' }
  | { kind: 'unconfirmed' }
  | { kind: 'failed'; message: string }
  | { kind: 'cancelled'; message: string; disarm?: boolean; signedOut?: boolean }

type AttemptStatus =
  | { kind: 'pending'; disarm?: boolean }
  | Exclude<DeletionOutcome, { kind: 'deleted' }>

interface DeletionAttemptView {
  owner: symbol
  userId: string
  status: AttemptStatus
}

export const useDeletionAttemptStore = create<{ current: DeletionAttemptView | null }>(() => ({
  current: null,
}))

interface AttemptOptions {
  target: DeletionTarget
  clerk: DeletionClerk
  verify: (sendDelete: () => Promise<void>) => Promise<unknown>
  pageLifetime: AbortSignal
}

const EVIDENCE_WAIT_MS = 2000
let holdOwner: symbol | undefined
let mountedPage: AbortSignal | undefined
let feedbackSession = new AbortController()

export function observeDeletionPage(signal: AbortSignal): void {
  mountedPage = signal
  signal.addEventListener('abort', () => {
    if (mountedPage === signal) mountedPage = undefined
  }, { once: true })
}

export function clearDeletionFeedbackForIdentity(userId: string | null): void {
  const { current } = useDeletionAttemptStore.getState()
  if (current && current.owner !== holdOwner && current.userId !== userId) {
    useDeletionAttemptStore.setState({ current: null })
  }
}

export function resetDeletionFeedbackSession(): void {
  // A session boundary invalidates feedback without interrupting an already-sent request.
  feedbackSession.abort()
  feedbackSession = new AbortController()
  const { current } = useDeletionAttemptStore.getState()
  if (current && current.owner !== holdOwner) {
    useDeletionAttemptStore.setState({ current: null })
  }
}

function hasDeletionEvidence(
  clerk: DeletionClerk, targetId: string, backendConfirmed: boolean, acceptClerkState: boolean,
): boolean {
  if (backendConfirmed) return true
  if (!acceptClerkState || clerk.user === undefined || clerk.user?.id === targetId) return false
  const sessions = clerk.client?.signedInSessions
  return sessions != null && !sessions.some((session) => session.user?.id === targetId)
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

async function waitForEvidence(evidence: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([evidence, new Promise<void>((resolve) => { timer = setTimeout(resolve, EVIDENCE_WAIT_MS) })])
  } finally {
    clearTimeout(timer)
  }
}

async function waitForRecovery(evidence: Promise<void>, page: AbortSignal, session: AbortSignal): Promise<void> {
  if (page.aborted || session.aborted) return
  const departed = deferred<void>()
  const onDeparture = (): void => departed.resolve()
  page.addEventListener('abort', onDeparture)
  session.addEventListener('abort', onDeparture)
  try {
    await Promise.race([evidence, departed.promise])
  } finally {
    page.removeEventListener('abort', onDeparture)
    session.removeEventListener('abort', onDeparture)
  }
}

class VerificationInterrupted extends Error {}

export async function runDeletionAttempt({
  target, clerk, verify, pageLifetime,
}: AttemptOptions): Promise<void> {
  const expiry = useSessionExpiryStore.getState()
  if (pageLifetime.aborted || (expiry.deletionPending && expiry.deletingUserId === target.id)) return

  const attempt = Symbol()
  const feedbackLifetime = feedbackSession.signal
  const originalSessionId = clerk.session?.id
  const canShowFeedback = (): boolean =>
    !feedbackLifetime.aborted && (clerk.session == null || clerk.session.id === originalSessionId)
  useDeletionAttemptStore.setState({ current: { owner: attempt, userId: target.id, status: { kind: 'pending' } } })
  function publish(status: AttemptStatus | null): void {
    if (useDeletionAttemptStore.getState().current?.owner === attempt) {
      useDeletionAttemptStore.setState({ current: status && { owner: attempt, userId: target.id, status } })
    }
  }

  if (!window.navigator.onLine) {
    publish({ kind: 'failed', message: "You're offline. Reconnect to the internet before deleting your account." })
    return
  }

  const evidence = deferred<void>()
  const verificationInterrupted = deferred<void>()
  const takeover = deferred<void>()
  const evidenceOrTakeover = Promise.race([evidence.promise, takeover.promise])
  let phase: 'request' | 'verification' | 'retry' | 'settled' = 'request'
  let anotherAccountWasActive = false
  let backendConfirmed = false
  let acceptClerkState = false
  let outcome: DeletionOutcome = { kind: 'unconfirmed' }

  const tookOver = (): boolean =>
    anotherAccountWasActive || (clerk.user != null && clerk.user.id !== target.id)
  const hasEvidence = (): boolean => hasDeletionEvidence(clerk, target.id, backendConfirmed, acceptClerkState)
  const canVerify = (): boolean =>
    phase !== 'settled' && !pageLifetime.aborted && !tookOver() && clerk.user?.id === target.id
  // A second attempt can start while the first request is still in flight.
  const ownsHold = (): boolean =>
    holdOwner === attempt && useSessionExpiryStore.getState().deletingUserId === target.id

  function observe(): void {
    // Leaving the route can close a verification prompt, but cannot recall a request Clerk already received.
    if (phase === 'verification' && !canVerify()) {
      phase = 'settled'
      verificationInterrupted.resolve()
    }
    if (hasEvidence()) evidence.resolve()
    if (tookOver()) takeover.resolve()
  }

  async function sendDelete(): Promise<void> {
    // Clerk deletes through /me, so the captured user object cannot bind a retry to that identity.
    if (!canVerify()) {
      throw new VerificationInterrupted()
    }
    if (phase === 'verification') phase = 'retry'
    try {
      await target.delete()
    } catch (error) {
      if (error && isClerkAPIResponseError(error) &&
          error.errors.some(({ code }) => code === 'session_reverification_required')) {
        if (!canVerify()) throw new VerificationInterrupted()
        if (phase === 'request') phase = 'verification'
      }
      throw error
    }
  }

  async function resolveOutcome(): Promise<DeletionOutcome> {
    const result = await Promise.race([
      evidence.promise.then(() => ({ kind: 'confirmed' }) as const),
      verificationInterrupted.promise.then(() => ({ kind: 'rejected', error: new VerificationInterrupted() }) as const),
      verify(sendDelete).then(
        (value) => ({ kind: 'resolved', value }) as const,
        (error: unknown) => ({ kind: 'rejected', error }) as const,
      ),
    ])
    phase = 'settled'

    if (!hasEvidence()) {
      if (result.kind === 'rejected') {
        const { error } = result
        if (error instanceof VerificationInterrupted) {
          const message = pageLifetime.aborted
            ? 'Verification was canceled. Your account was not deleted.'
            : 'You were signed out before verification finished. Reload this page to check your account.'
          return { kind: 'cancelled', message, disarm: true, signedOut: clerk.user == null && !pageLifetime.aborted }
        }
        if (error && isReverificationCancelledError(error)) {
          return { kind: 'cancelled', message: 'Verification was canceled. Your account was not deleted.' }
        }
        if (error && isClerkAPIResponseError(error) && error.status >= 400 && error.status < 500) {
          const detail = error.errors[0]
          return {
            kind: 'failed',
            message: detail?.longMessage || detail?.message || 'Could not delete your account right now. Please try again.',
          }
        }
        if (canShowFeedback()) publish({ kind: 'pending', disarm: true })
        await waitForEvidence(evidenceOrTakeover)
      } else if (result.kind === 'resolved') {
        // A retry that needs verification again resolves to Clerk's error wrapper.
        if (typeof result.value === 'object' && result.value !== null && 'clerk_error' in result.value) {
          return { kind: 'failed', message: 'Could not verify your identity. Please try again.' }
        }
        // Clerk can resolve a failed fetch when it cannot confirm the browser is online.
        acceptClerkState = isValidBrowserOnline()
        if (!acceptClerkState && canShowFeedback()) publish({ kind: 'unconfirmed' })
        observe()
        await waitForEvidence(evidenceOrTakeover)
      }
    }

    const confirmedWithinWait = hasEvidence()
    acceptClerkState = false
    // Keep listening past the deadline only while the recovery message has a page to display it.
    if (!confirmedWithinWait && mountedPage && !tookOver() && canShowFeedback()) {
      const recoveryPage = mountedPage
      publish({ kind: 'unconfirmed' })
      await waitForRecovery(evidenceOrTakeover, recoveryPage, feedbackLifetime)
    }
    const deleted = confirmedWithinWait || hasEvidence()
    if (!deleted) return { kind: 'unconfirmed' }

    if (!tookOver()) {
      runAccountDeletedTeardown({ targetUserId: target.id, clerk, anotherAccountTookOver: tookOver })
    }
    return { kind: 'deleted' }
  }

  let stopObserving: (() => void) | undefined
  const stopEvidence = accountDeletionEvidence.subscribe((userId) => {
    if (userId !== target.id) return
    backendConfirmed = true
    observe()
  })
  try {
    holdOwner = attempt
    expiry.beginDeletion(target.id)
    stopObserving = clerk.addListener(({ user }) => {
      if ((user != null && user.id !== target.id) || (clerk.user != null && clerk.user.id !== target.id)) {
        anotherAccountWasActive = true
      }
      observe()
    })
    pageLifetime.addEventListener('abort', observe)
    outcome = await resolveOutcome()
  } catch {
    outcome = { kind: 'unconfirmed' }
  } finally {
    phase = 'settled'
    pageLifetime.removeEventListener('abort', observe)
    stopObserving?.()
    stopEvidence()
    if (ownsHold()) {
      if (outcome.kind === 'deleted') {
        expiry.finishDeletion()
      } else {
        expiry.cancelDeletion()
      }
    }
    if (holdOwner === attempt) holdOwner = undefined

    const refusalAfterSignOut = outcome.kind === 'failed' && clerk.user == null
    publish(outcome.kind === 'deleted' || tookOver() || !canShowFeedback() || refusalAfterSignOut ? null : outcome)
  }
}
