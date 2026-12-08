import { isClerkAPIResponseError, isReverificationCancelledError } from '@clerk/clerk-react/errors'
import type { NavigateFunction } from 'react-router-dom'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runAccountDeletedTeardown } from './accountDeletedTeardown'
import { navigateToDeletionConfirmation } from './accountDeletionNavigation'
import { accountDeletionEvidence } from './accountDeletionSignals'

interface DeletionTarget {
  id: string
  delete: () => Promise<void>
}

interface DeletionClerk {
  user: { id: string } | null | undefined
  client?: { signedInSessions: { user?: { id: string } | null }[] } | null
  addListener: (listener: (resources: { user?: { id: string } | null }) => void) => () => void
  signOut: (options: { redirectUrl: string }) => Promise<void>
}

type DeletionOutcome =
  | { kind: 'deleted'; navigation: 'mounted' | 'reloading' }
  | { kind: 'unconfirmed' }
  | { kind: 'failed' | 'cancelled'; message: string; disarm?: boolean }
  | { kind: 'taken-over'; deleted: boolean }

interface AttemptOptions {
  target: DeletionTarget
  clerk: DeletionClerk
  verify: (sendDelete: () => Promise<void>) => Promise<unknown>
  navigate: NavigateFunction
  pageLifetime: AbortSignal
  disarm: () => void
  showUnconfirmed: () => void
}

const EVIDENCE_WAIT_MS = 2000

function browserCanConfirmClerkResponse(): boolean {
  // Clerk JS 5.128.3 can resolve a failed fetch when @clerk/shared's isValidBrowserOnline returns false.
  const browser = window.navigator as Navigator & { connection?: { rtt?: number; downlink?: number } }
  return browser.onLine && browser.connection?.rtt !== 0 && browser.connection?.downlink !== 0 &&
    !browser.webdriver &&
    !/bot|spider|crawl|APIs-Google|mediapartners|Google Favicon|FeedFetcher|Google-Read-Aloud|DuplexWeb-Google|googleweblight|bing|yandex|baidu|duckduck|yahoo|ecosia|ia_archiver|facebook|instagram|pinterest|reddit|slack|twitter|whatsapp|youtube|semrush/i.test(browser.userAgent)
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

class VerificationInterrupted extends Error {}

export async function runDeletionAttempt({
  target, clerk, verify, navigate, pageLifetime, disarm, showUnconfirmed,
}: AttemptOptions): Promise<DeletionOutcome> {
  if (!window.navigator.onLine) {
    return { kind: 'failed', message: "You're offline. Reconnect to the internet before deleting your account." }
  }

  const expiry = useSessionExpiryStore.getState()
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

  function observe(): void {
    if (phase === 'verification' && !canVerify()) {
      phase = 'settled'
      verificationInterrupted.resolve()
    }
    if (hasEvidence()) evidence.resolve()
    if (pageLifetime.aborted || tookOver()) recoveryEnded.resolve()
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
      if (isClerkAPIResponseError(error) &&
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
          return { kind: 'cancelled', message: 'The signed-in account changed. Your account was not deleted.', disarm: true }
        }
        if (isReverificationCancelledError(error)) {
          return { kind: 'cancelled', message: 'Verification was canceled. Your account was not deleted.' }
        }
        if (isClerkAPIResponseError(error) && error.status >= 400 && error.status < 500) {
          const detail = error.errors[0]
          return {
            kind: 'failed',
            message: detail?.longMessage || detail?.message || 'Could not delete your account right now. Please try again.',
          }
        }
        if (!pageLifetime.aborted && !tookOver()) disarm()
        await waitForEvidence(evidence.promise)
      } else if (result.kind === 'resolved') {
        // A retry that needs verification again resolves to Clerk's error wrapper.
        if (typeof result.value === 'object' && result.value !== null && 'clerk_error' in result.value) {
          return { kind: 'failed', message: 'Could not verify your identity. Please try again.' }
        }
        acceptClerkState = browserCanConfirmClerkResponse()
        if (acceptClerkState) {
          observe()
          await waitForEvidence(evidence.promise)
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
    if (tookOver()) return { kind: 'taken-over', deleted }
    if (!deleted) return { kind: 'unconfirmed' }

    const teardown = await runAccountDeletedTeardown({
      targetUserId: target.id,
      getActiveUserId: () => clerk.user?.id ?? null,
      anotherAccountTookOver: tookOver,
      goToConfirmation: async () => {
        const navigation = await navigateToDeletionConfirmation(navigate, () => !tookOver())
        if (navigation === 'reloading') expiry.clearAccountDeleted()
        return navigation
      },
      signOut: (options) => clerk.signOut(options),
    })
    return teardown.kind === 'skipped' || teardown.navigation === 'skipped'
      ? { kind: 'taken-over', deleted: true }
      : { kind: 'deleted', navigation: teardown.navigation }
  }

  let stopObserving: (() => void) | undefined
  const stopEvidence = accountDeletionEvidence.subscribe((userId) => {
    if (userId !== target.id) return
    backendConfirmed = true
    observe()
  })
  try {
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
      outcome = { kind: 'taken-over', deleted: false }
    }
    return outcome
  } finally {
    phase = 'settled'
    pageLifetime.removeEventListener('abort', observe)
    stopObserving?.()
    stopEvidence()
    if (outcome.kind === 'deleted' || (outcome.kind === 'taken-over' && outcome.deleted)) {
      if (outcome.kind !== 'deleted' || outcome.navigation !== 'reloading') expiry.finishDeletion()
    } else {
      expiry.cancelDeletion()
    }
  }
}
