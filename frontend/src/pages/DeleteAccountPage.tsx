import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useClerk, useReverification, useUser } from '@clerk/clerk-react'
import { AppleRevocationInstructions } from '../components/AppleRevocationInstructions'
import { isDevMode } from '../config'
import { useAuthActions } from '../hooks/useAuthActions'
import { usePageTitle } from '../hooks/usePageTitle'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runDeletionAttempt } from '../utils/accountDeletionAttempt'
import { ACCOUNT_DELETED_PATH, DELETE_ACCOUNT_PATH } from '../utils/accountDeletionSignals'

const CONFIRMATION_WORD = 'DELETE'
type DeletionUser = NonNullable<ReturnType<typeof useUser>['user']>

function accountEmail(user: DeletionUser | null | undefined): string | undefined {
  return user?.primaryEmailAddress?.emailAddress ?? user?.emailAddresses[0]?.emailAddress
}

function signInMethods(user: DeletionUser): string {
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

function UnconfirmedDeletionMessage({ signedInAsTarget }: { signedInAsTarget: boolean }): ReactNode {
  return (
    <section className="space-y-3 text-sm text-gray-700">
      <h2 className="font-semibold text-gray-900">Deletion could not be confirmed</h2>
      <p role="alert">Check your internet connection and reload the Delete account page.</p>
      {signedInAsTarget && <p>If the same account opens after you reload, deletion did not complete.</p>}
      <p>
        A sign-in prompt only means this browser is signed out. It does not confirm deletion.
        If you still cannot tell what happened, contact <a className="underline" href="mailto:support@tiddly.me">support@tiddly.me</a>.
      </p>
      <a className="inline-flex min-h-11 items-center font-medium text-blue-800 underline" href={DELETE_ACCOUNT_PATH}>
        Reload the Delete account page
      </a>
    </section>
  )
}

function SignedInDeleteAccountPage(): ReactNode {
  const { user } = useUser()
  const clerk = useClerk()
  const navigate = useNavigate()
  const { logout } = useAuthActions()
  const deletionPending = useSessionExpiryStore((state) => state.deletionPending)
  const activeAttempt = useRef<AbortController | null>(null)
  const confirmationOwner = useRef<string | null>(null)
  const displayedId = user?.id ?? null
  const [confirmation, setConfirmation] = useState({ userId: displayedId, text: '' })
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [recovery, setRecovery] = useState<{ targetId: string; kind: 'unconfirmed' | 'reloading' } | null>(null)
  if (confirmation.userId !== displayedId) {
    setConfirmation({ userId: displayedId, text: '' })
  }
  const confirmationText = confirmation.userId === displayedId ? confirmation.text : ''
  const confirmed = confirmationText.trim().toUpperCase() === CONFIRMATION_WORD

  useEffect(() => {
    const unsubscribe = clerk.addListener(({ user: liveUser }) => {
      if (confirmationOwner.current !== (liveUser?.id ?? null)) {
        confirmationOwner.current = null
        setConfirmation((previous) => previous.text ? { ...previous, text: '' } : previous)
      }
    })
    return () => {
      unsubscribe()
      activeAttempt.current?.abort()
    }
  }, [clerk])

  const verify = useReverification((sendDelete: () => Promise<void>) => sendDelete())

  function disarm(): void {
    confirmationOwner.current = null
    setConfirmation((previous) => ({ ...previous, text: '' }))
  }

  async function confirm(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!confirmed || activeAttempt.current || useSessionExpiryStore.getState().deletionPending) return
    if (!user) {
      setFeedback({ kind: 'error', text: 'Could not read your signed-in account. Reload the page and try again.' })
      return
    }
    if (confirmationOwner.current !== user.id) return

    const targetId = user.id
    const targetEmail = accountEmail(user) ?? 'the previous account'
    const lifetime = new AbortController()
    activeAttempt.current = lifetime
    setFeedback(null)
    try {
      const outcome = await runDeletionAttempt({
        target: user, clerk, verify, navigate, pageLifetime: lifetime.signal, disarm,
        showUnconfirmed: () => {
          disarm()
          setRecovery({ targetId, kind: 'unconfirmed' })
        },
      })
      if (lifetime.signal.aborted) return
      setRecovery(outcome.kind === 'deleted' && outcome.navigation === 'reloading' ? { targetId, kind: 'reloading' } : null)
      if (outcome.kind === 'taken-over') {
        disarm()
        const outcomeText = outcome.deleted ? `${targetEmail} was deleted.` : `Deletion of ${targetEmail} could not be confirmed.`
        const email = accountEmail(clerk.user)
        const accountText = email ? `You are now signed in as ${email}.` : 'This tab switched accounts during deletion.'
        setFeedback({ kind: 'status', text: `${outcomeText} ${accountText}` })
      } else if (outcome.kind === 'failed' || outcome.kind === 'cancelled') {
        if (outcome.disarm) disarm()
        setFeedback({ kind: outcome.kind === 'failed' ? 'error' : 'status', text: outcome.message })
      }
    } finally {
      activeAttempt.current = null
    }
  }

  if (recovery && (displayedId === null || displayedId === recovery.targetId) &&
      (clerk.user == null || clerk.user.id === recovery.targetId)) {
    if (recovery.kind === 'unconfirmed') {
      return <UnconfirmedDeletionMessage signedInAsTarget={clerk.user?.id === recovery.targetId} />
    }
    return (
      <section className="space-y-3 text-sm text-gray-700">
        <p role="status">Your Tiddly account has been deleted.</p>
        <a className="inline-flex min-h-11 items-center font-medium text-blue-800 underline" href={ACCOUNT_DELETED_PATH}>
          Open the confirmation page
        </a>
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
