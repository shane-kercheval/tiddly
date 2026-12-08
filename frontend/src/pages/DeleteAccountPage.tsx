import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useClerk, useReverification, useUser } from '@clerk/clerk-react'
import { isClerkAPIResponseError, isReverificationCancelledError } from '@clerk/clerk-react/errors'
import type { UserResource } from '@clerk/shared/types'
import { AppleRevocationInstructions } from '../components/AppleRevocationInstructions'
import { isDevMode } from '../config'
import { useAuthActions } from '../hooks/useAuthActions'
import { usePageTitle } from '../hooks/usePageTitle'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runAccountDeletedTeardown } from '../utils/accountDeletedTeardown'

const CONFIRMATION_WORD = 'DELETE'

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

function SignedInDeleteAccountPage(): ReactNode {
  const { user } = useUser()
  const clerk = useClerk()
  const navigate = useNavigate()
  const { logout } = useAuthActions()
  const deletionPending = useSessionExpiryStore((state) => state.deletionPending)
  const inFlight = useRef(false)
  const [confirmation, setConfirmation] = useState('')
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const confirmed = confirmation.trim().toUpperCase() === CONFIRMATION_WORD

  const deleteAccount = useReverification(async (target: UserResource, targetId: string) => {
    // Clerk deletes through /me, so the captured user object alone does not bind a retry to that identity.
    if (clerk.user?.id !== targetId) throw new DeletionIdentityChangedError()
    return target.delete()
  })

  async function confirm(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const expiry = useSessionExpiryStore.getState()
    if (!confirmed || inFlight.current || expiry.deletionPending) return
    if (!user) {
      setFeedback({ kind: 'error', text: 'Could not read your signed-in account. Reload the page and try again.' })
      return
    }

    const targetUser = user
    const targetUserId = user.id
    inFlight.current = true
    setFeedback(null)
    let deleted = false
    let handedOff = false
    try {
      expiry.beginDeletion(targetUserId)
      const result = await deleteAccount(targetUser, targetUserId)
      // Clerk's wrapper resolves with this value when the retry after verification needs verification again.
      if (hasClerkError(result)) {
        setFeedback({ kind: 'error', text: 'Could not verify your identity. Please try again.' })
        return
      }

      deleted = true
      handedOff = await runAccountDeletedTeardown({
        targetUserId,
        getActiveUserId: () => clerk.user?.id ?? null,
        navigate,
        signOut: (options) => clerk.signOut(options),
      })
      if (!handedOff) {
        const email = accountEmail(clerk.user)
        setConfirmation('')
        setFeedback({
          kind: 'status',
          text: email
            ? `Your previous account was deleted. You are now signed in as ${email}.`
            : 'Your previous account was deleted. You are signed in to a different account.',
        })
      }
    } catch (error) {
      if (deleted) {
        setConfirmation('')
        setFeedback({
          kind: 'error',
          text: 'Your account was deleted, but we could not open the confirmation page. Return to the homepage.',
        })
      } else {
        if (error instanceof DeletionIdentityChangedError) setConfirmation('')
        setFeedback(deleteFailure(error))
      }
    } finally {
      // The confirmation page releases the hold after the router commits the transition.
      if (!handedOff) {
        if (deleted) expiry.finishDeletion()
        else expiry.cancelDeletion()
      }
      inFlight.current = false
    }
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
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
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
      <Link to="/app/settings/account" className="inline-flex min-h-11 items-center text-sm font-medium text-blue-800 underline">
        Back to Account settings
      </Link>
    </main>
  )
}
