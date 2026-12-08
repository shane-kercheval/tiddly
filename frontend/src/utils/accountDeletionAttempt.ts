import { isClerkAPIResponseError, isReverificationCancelledError } from '@clerk/clerk-react/errors'
import { isValidBrowserOnline } from '@clerk/shared/browser'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runAccountDeletedTeardown, type AccountDeletionClerk } from './accountDeletedTeardown'
import { accountDeletionEvidence } from './accountDeletionSignals'

interface DeletionTarget {
  id: string
  delete: () => Promise<void>
}

interface DeletionClerk extends AccountDeletionClerk {
  client?: { signedInSessions: { user?: { id: string } | null }[] } | null
}

type DeletionOutcome =
  | { kind: 'deleted' }
  | { kind: 'unconfirmed' }
  | { kind: 'failed' | 'cancelled'; message: string; disarm?: boolean }
  | { kind: 'taken-over'; result: 'deleted' | 'refused' | 'unconfirmed' }

interface AttemptOptions {
  target: DeletionTarget
  clerk: DeletionClerk
  verify: (sendDelete: () => Promise<void>) => Promise<unknown>
  pageLifetime: AbortSignal
  disarm: () => void
  showUnconfirmed: () => void
}

const EVIDENCE_WAIT_MS = 2000
let holdOwner: symbol | undefined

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

class VerificationInterrupted extends Error {}

export async function runDeletionAttempt({
  target, clerk, verify, pageLifetime, disarm, showUnconfirmed,
}: AttemptOptions): Promise<DeletionOutcome> {
  if (!window.navigator.onLine) {
    return { kind: 'failed', message: "You're offline. Reconnect to the internet before deleting your account." }
  }

  const expiry = useSessionExpiryStore.getState()
  const attempt = Symbol()
  const evidence = deferred<void>()
  const verificationInterrupted = deferred<void>()
  const recoveryEnded = deferred<void>()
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
    if (phase === 'verification' && !canVerify()) {
      phase = 'settled'
      verificationInterrupted.resolve()
    }
    if (hasEvidence()) evidence.resolve()
    if (pageLifetime.aborted || tookOver()) {
      // The route can remount before a sent Clerk request settles. Only the owning attempt can clear its hold.
      recoveryEnded.resolve()
    }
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
          return { kind: 'cancelled', message: 'You were signed out before verification finished. Reload this page to check your account.', disarm: true }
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
        if (!pageLifetime.aborted && !tookOver()) disarm()
        await waitForEvidence(Promise.race([evidence.promise, recoveryEnded.promise]))
      } else if (result.kind === 'resolved') {
        // A retry that needs verification again resolves to Clerk's error wrapper.
        if (typeof result.value === 'object' && result.value !== null && 'clerk_error' in result.value) {
          return { kind: 'failed', message: 'Could not verify your identity. Please try again.' }
        }
        // Clerk can resolve a failed fetch when it cannot confirm the browser is online.
        acceptClerkState = isValidBrowserOnline()
        if (acceptClerkState) {
          observe()
          await waitForEvidence(Promise.race([evidence.promise, recoveryEnded.promise]))
        }
      }
    }

    const confirmedWithinWait = hasEvidence()
    acceptClerkState = false
    if (!confirmedWithinWait && !pageLifetime.aborted && !tookOver()) {
      showUnconfirmed()
      await Promise.race([evidence.promise, recoveryEnded.promise])
    }
    const deleted = confirmedWithinWait || hasEvidence()
    if (tookOver()) return { kind: 'taken-over', result: deleted ? 'deleted' : 'unconfirmed' }
    if (!deleted) return { kind: 'unconfirmed' }

    const completed = runAccountDeletedTeardown({
      targetUserId: target.id,
      clerk,
      anotherAccountTookOver: tookOver,
    })
    return completed ? { kind: 'deleted' } : { kind: 'taken-over', result: 'deleted' }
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
    if ((outcome.kind === 'failed' || outcome.kind === 'cancelled') && tookOver()) {
      outcome = { kind: 'taken-over', result: 'refused' }
    }
    return outcome
  } finally {
    phase = 'settled'
    pageLifetime.removeEventListener('abort', observe)
    stopObserving?.()
    stopEvidence()
    if (ownsHold()) {
      if (outcome.kind === 'deleted' || (outcome.kind === 'taken-over' && outcome.result === 'deleted')) {
        expiry.finishDeletion()
      } else {
        expiry.cancelDeletion()
      }
    }
    if (holdOwner === attempt) holdOwner = undefined
  }
}
