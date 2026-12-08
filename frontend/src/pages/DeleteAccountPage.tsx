import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useClerk, useReverification, useUser } from '@clerk/clerk-react'
import { isClerkAPIResponseError, isReverificationCancelledError } from '@clerk/clerk-react/errors'
import { AppleRevocationInstructions } from '../components/AppleRevocationInstructions'
import { isDevMode } from '../config'
import { useAuthActions } from '../hooks/useAuthActions'
import { usePageTitle } from '../hooks/usePageTitle'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runAccountDeletedTeardown } from '../utils/accountDeletedTeardown'
import { navigateToDeletionView } from '../utils/accountDeletionNavigation'
import {
  ACCOUNT_DELETED_PATH, accountDeletionEvidence, DELETION_UNCONFIRMED_PATH, deletionViewMounted, DELETE_ACCOUNT_PATH,
} from '../utils/accountDeletionSignals'

const CONFIRMATION_WORD = 'DELETE'
const CLERK_DELETION_UPDATE_WAIT_MS = 2000
type UserResource = NonNullable<ReturnType<typeof useUser>['user']>

type AttemptSignal = { kind: 'confirmed' } | { kind: 'verification-interrupted' }

interface DeletionAttempt {
  target: UserResource
  targetId: string
  phase: 'request' | 'verification' | 'settled'
  verificationStarted: boolean
  beginVerification: () => void
  interruptVerification: () => void
}

class DeletionIdentityChangedError extends Error {}

function hasClerkError(value: unknown): value is { clerk_error: unknown } {
  return typeof value === 'object' && value !== null && 'clerk_error' in value
}

function accountEmail(user: UserResource | null | undefined): string | undefined {
  return user?.primaryEmailAddress?.emailAddress ?? user?.emailAddresses[0]?.emailAddress
}

function signInMethods(user: UserResource): string {
  const methods = new Set(
    user.externalAccounts
      .filter((account) => account.verification?.status === 'verified')
      .map((account) => {
        if (account.provider === 'google') return 'Google'
        if (account.provider === 'apple') return 'Apple'
        return account.providerTitle() || account.provider.charAt(0).toUpperCase() + account.provider.slice(1)
      }),
  )
  if (user.passwordEnabled) methods.add('Email and password')
  return [...methods].join(', ') || 'Email verification code'
}

type Feedback = { kind: 'error' | 'status'; text: string }

function deleteFailure(error: unknown): Feedback {
  if (isReverificationCancelledError(error)) {
    return { kind: 'status', text: 'Verification was canceled. Your account was not deleted.' }
  }
  if (error instanceof DeletionIdentityChangedError) {
    return { kind: 'status', text: 'The signed-in account changed. Your account was not deleted.' }
  }
  const clerkError = isClerkAPIResponseError(error) ? error.errors[0] : undefined
  return {
    kind: 'error',
    text: clerkError?.longMessage || clerkError?.message || 'Could not delete your account right now. Please try again.',
  }
}

function UnconfirmedDeletionMessage(): ReactNode {
  return (
    <div className="space-y-3 text-sm text-gray-700">
      <p role="alert">Check your internet connection and reload the Delete account page.</p>
      <p>If the same account opens after you reload, deletion did not complete.</p>
      <p>
        A sign-in prompt only means this browser is signed out. It does not confirm deletion.
        If you still cannot tell what happened, contact <a className="underline" href="mailto:support@tiddly.me">support@tiddly.me</a>.
      </p>
      <a className="inline-flex min-h-11 items-center font-medium text-blue-800 underline" href={DELETE_ACCOUNT_PATH}>
        Reload the Delete account page
      </a>
    </div>
  )
}

export function AccountDeletionUnconfirmed(): ReactNode {
  usePageTitle('Deletion could not be confirmed')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
    deletionViewMounted.publish(DELETION_UNCONFIRMED_PATH)
  }, [])
  return (
    <main className="mx-auto w-full max-w-xl space-y-5 px-4 py-6 sm:px-6 sm:py-10">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold text-gray-900">Deletion could not be confirmed</h1>
      <UnconfirmedDeletionMessage />
    </main>
  )
}

function SignedInDeleteAccountPage(): ReactNode {
  const { user } = useUser()
  const clerk = useClerk()
  const navigate = useNavigate()
  const { logout } = useAuthActions()
  const deletionPending = useSessionExpiryStore((state) => state.deletionPending)
  const activeAttempt = useRef<DeletionAttempt | null>(null)
  const pageMounted = useRef(false)
  const confirmationOwner = useRef<string | null>(null)
  const displayedId = user?.id ?? null
  const [confirmation, setConfirmation] = useState({ userId: displayedId, text: '' })
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [unconfirmed, setUnconfirmed] = useState(false)
  if (confirmation.userId !== displayedId) {
    setConfirmation({ userId: displayedId, text: '' })
  }
  const confirmationText = confirmation.userId === displayedId ? confirmation.text : ''
  const confirmed = confirmationText.trim().toUpperCase() === CONFIRMATION_WORD

  useEffect(() => {
    pageMounted.current = true
    const unsubscribe = clerk.addListener(({ user: liveUser }) => {
      if (confirmationOwner.current !== (liveUser?.id ?? null)) {
        confirmationOwner.current = null
        setConfirmation((previous) => previous.text ? { ...previous, text: '' } : previous)
      }
    })
    return () => {
      pageMounted.current = false
      unsubscribe()
      activeAttempt.current?.interruptVerification()
    }
  }, [clerk])

  const deleteAccount = useReverification(async (attempt: DeletionAttempt) => {
    // Clerk deletes through /me, so a captured user object does not bind a retry to that identity.
    if (attempt.phase === 'settled' || clerk.user?.id !== attempt.targetId) {
      throw new DeletionIdentityChangedError()
    }
    attempt.phase = 'request'
    try {
      return await attempt.target.delete()
    } catch (error) {
      if (
        isClerkAPIResponseError(error) &&
        error.errors.some(({ code }) => code === 'session_reverification_required')
      ) {
        attempt.beginVerification()
      }
      throw error
    }
  })

  async function confirm(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const expiry = useSessionExpiryStore.getState()
    if (!confirmed || activeAttempt.current || expiry.deletionPending || unconfirmed) return
    if (!user) {
      setFeedback({ kind: 'error', text: 'Could not read your signed-in account. Reload the page and try again.' })
      return
    }
    if (confirmationOwner.current !== user.id) return

    const targetUserId = user.id
    let anotherAccountWasActive = false
    let resolvedWithoutError = false
    let deleted = false
    let notify!: (result: AttemptSignal) => void
    const signal = new Promise<AttemptSignal>((resolve) => { notify = resolve })
    const attempt: DeletionAttempt = {
      target: user,
      targetId: targetUserId,
      phase: 'request',
      verificationStarted: false,
      beginVerification: () => {
        if (attempt.verificationStarted || attempt.phase === 'settled') return
        attempt.verificationStarted = true
        attempt.phase = 'verification'
        if (!pageMounted.current || clerk.user?.id !== targetUserId) attempt.interruptVerification()
      },
      interruptVerification: () => {
        if (attempt.phase !== 'verification') return
        attempt.phase = 'settled'
        notify({ kind: 'verification-interrupted' })
      },
    }
    const observeIdentity = (liveUser: UserResource | null | undefined): void => {
      if (liveUser && liveUser.id !== targetUserId) anotherAccountWasActive = true
      if (liveUser?.id !== targetUserId) attempt.interruptVerification()
      if (
        resolvedWithoutError && clerk.user !== undefined && clerk.user?.id !== targetUserId &&
        !clerk.client?.signedInSessions.some((session) => session.user?.id === targetUserId)
      ) {
        notify({ kind: 'confirmed' })
      }
    }
    const anotherAccountTookOver = (): boolean => {
      observeIdentity(clerk.user)
      return anotherAccountWasActive
    }
    const clearConfirmation = (): void => {
      confirmationOwner.current = null
      setConfirmation((previous) => ({ ...previous, text: '' }))
    }
    let stopObserving = (): void => {}
    let stopEvidence = (): void => {}

    activeAttempt.current = attempt
    setFeedback(null)
    try {
      expiry.beginDeletion(targetUserId)
      stopObserving = clerk.addListener(({ user: liveUser }) => observeIdentity(liveUser))
      stopEvidence = accountDeletionEvidence.subscribe((deletedUserId) => {
        if (deletedUserId === targetUserId) notify({ kind: 'confirmed' })
      })
      observeIdentity(clerk.user)
      const result = await Promise.race([
        signal,
        deleteAccount(attempt).then(
          (value) => ({ kind: 'resolved', value }) as const,
          (error: unknown) => ({ kind: 'rejected', error }) as const,
        ),
      ])
      attempt.phase = 'settled'

      if (result.kind === 'verification-interrupted') throw new DeletionIdentityChangedError()
      if (result.kind === 'rejected' && (
        isClerkAPIResponseError(result.error) ||
        isReverificationCancelledError(result.error) ||
        result.error instanceof DeletionIdentityChangedError
      )) {
        throw result.error
      }
      // Clerk's wrapper resolves with this value when the retry after verification needs verification again.
      if (result.kind === 'resolved' && hasClerkError(result.value)) {
        setFeedback({ kind: 'error', text: 'Could not verify your identity. Please try again.' })
        return
      }

      if (result.kind === 'confirmed') {
        deleted = true
      } else if (result.kind === 'resolved') {
        resolvedWithoutError = true
        observeIdentity(clerk.user)
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          // The browser SDK can publish the updated client after the delete promise settles.
          const timeout = new Promise<false>((resolve) => {
            timer = setTimeout(() => resolve(false), CLERK_DELETION_UPDATE_WAIT_MS)
          })
          deleted = await Promise.race([signal.then(({ kind }) => kind === 'confirmed'), timeout])
        } finally {
          clearTimeout(timer)
        }
      }

      if (!deleted) {
        clearConfirmation()
        setUnconfirmed(true)
        if (!anotherAccountTookOver()) {
          await navigateToDeletionView(navigate, DELETION_UNCONFIRMED_PATH, () => !anotherAccountTookOver())
        }
        return
      }

      const handedOff = await runAccountDeletedTeardown({
        targetUserId,
        getActiveUserId: () => clerk.user?.id ?? null,
        anotherAccountTookOver,
        navigate: async () => {
          const destination = await navigateToDeletionView(navigate, ACCOUNT_DELETED_PATH, () => !anotherAccountTookOver())
          if (destination === 'reloading') expiry.clearAccountDeleted()
        },
        signOut: (options) => clerk.signOut(options),
      })
      if (!handedOff) {
        const email = accountEmail(clerk.user)
        clearConfirmation()
        setFeedback({
          kind: 'status',
          text: email
            ? `Your previous account was deleted. You are now signed in as ${email}.`
            : 'Your previous account was deleted. This tab switched accounts during deletion.',
        })
      }
    } catch (error) {
      if (deleted) {
        clearConfirmation()
        setFeedback({
          kind: 'error',
          text: 'Your account was deleted, but we could not open the confirmation page. Return to the homepage.',
        })
      } else if (
        isClerkAPIResponseError(error) ||
        isReverificationCancelledError(error) ||
        error instanceof DeletionIdentityChangedError
      ) {
        if (error instanceof DeletionIdentityChangedError) clearConfirmation()
        setFeedback(deleteFailure(error))
      } else {
        clearConfirmation()
        setUnconfirmed(true)
      }
    } finally {
      attempt.phase = 'settled'
      stopObserving()
      stopEvidence()
      activeAttempt.current = null
      if (deleted) expiry.finishDeletion()
      else expiry.cancelDeletion()
    }
  }

  if (unconfirmed) {
    return (
      <section className="space-y-3">
        <h2 className="font-semibold text-gray-900">Deletion could not be confirmed</h2>
        <UnconfirmedDeletionMessage />
      </section>
    )
  }

  return (
    <>
      <section aria-label="Signed-in account" className="rounded-lg border border-gray-200 bg-white p-4 text-sm">
        <p className="text-gray-600">Signed in as</p>
        <p className="break-all font-semibold text-gray-900">{accountEmail(user) ?? 'Email unavailable'}</p>
        {user && <p className="mt-1 text-gray-600">Sign-in method: {signInMethods(user)}</p>}
        <button
          type="button"
          onClick={logout}
          disabled={deletionPending}
          className="inline-flex min-h-11 items-center font-medium text-blue-800 underline disabled:opacity-50"
        >
          Not you? Sign out
        </button>
      </section>

      <section className="space-y-3 text-sm text-gray-700">
        <h2 className="text-base font-semibold text-gray-900">What deleting your account removes</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>All bookmarks, notes, and prompt templates, including archived items and items in Trash</li>
          <li>All tags, saved filters, and collections</li>
          <li>Version history and links between items</li>
          <li>Personal access tokens</li>
          <li>Public share links (any existing share links stop working)</li>
          <li>Your sign-in (email, password, and any connected Google or Apple sign-in), managed by our authentication provider, Clerk</li>
        </ul>
        <p>
          Your account is deleted immediately and cannot be restored. Remaining data is removed within 30 days.{' '}
          <Link to="/privacy" className="font-medium text-blue-800 underline">
            See the Data Retention section of the Privacy Policy.
          </Link>
        </p>
      </section>

      <AppleRevocationInstructions />

      <form onSubmit={(event) => void confirm(event)} className="space-y-3">
        <label htmlFor="delete-confirmation" className="block text-sm font-medium text-gray-900">
          Type {CONFIRMATION_WORD} to confirm
        </label>
        <input
          id="delete-confirmation"
          type="text"
          value={confirmationText}
          onChange={(event) => {
            confirmationOwner.current = displayedId
            setConfirmation({ userId: displayedId, text: event.target.value })
          }}
          disabled={deletionPending}
          placeholder={CONFIRMATION_WORD}
          autoCapitalize="characters"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          className="block min-h-11 w-full rounded-lg border border-gray-300 px-3 text-base sm:max-w-xs"
        />
        {feedback?.kind === 'error' && (
          <p role="alert" className="break-words rounded-lg bg-red-50 p-3 text-sm text-red-900">{feedback.text}</p>
        )}
        <p role="status" className={feedback?.kind === 'status' ? 'break-words text-sm text-gray-700' : 'sr-only'}>
          {deletionPending ? 'Deleting account...' : feedback?.kind === 'status' ? feedback.text : ''}
        </p>
        <button
          type="submit"
          disabled={!confirmed || deletionPending}
          className="min-h-11 w-full rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:bg-red-300 sm:w-auto"
        >
          {deletionPending ? 'Deleting account...' : 'Delete account'}
        </button>
      </form>
    </>
  )
}

export function DeleteAccountPage(): ReactNode {
  usePageTitle('Delete account')
  const deletionPending = useSessionExpiryStore((state) => state.deletionPending)

  return (
    <main className="mx-auto w-full max-w-xl space-y-5 px-4 py-6 sm:px-6 sm:py-10">
      <h1 className="text-2xl font-bold text-gray-900">Delete account</h1>
      {isDevMode
        ? (
          <>
            <p className="text-sm text-yellow-800">Dev mode: authentication is bypassed, so there is no account to delete.</p>
            <AppleRevocationInstructions />
          </>
        )
        : <SignedInDeleteAccountPage />}
      {deletionPending ? (
        <span aria-disabled="true" className="inline-flex min-h-11 items-center text-sm text-gray-500">
          Back to Account settings
        </span>
      ) : (
        <Link to="/app/settings/account" className="inline-flex min-h-11 items-center text-sm font-medium text-blue-800 underline">
          Back to Account settings
        </Link>
      )}
    </main>
  )
}
