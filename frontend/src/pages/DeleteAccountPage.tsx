import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useClerk, useReverification, useUser } from '@clerk/clerk-react'
import { AccountDeletionNotice } from '../components/AccountDeletionNotice'
import { AppleRevocationInstructions } from '../components/AppleRevocationInstructions'
import { isDevMode } from '../config'
import { useAuthActions } from '../hooks/useAuthActions'
import { usePageTitle } from '../hooks/usePageTitle'
import { useSessionExpiryStore } from '../stores/sessionExpiryStore'
import { runDeletionAttempt } from '../utils/accountDeletionAttempt'
import { DELETE_ACCOUNT_PATH } from '../utils/accountDeletionSignals'

const CONFIRMATION_WORD = 'DELETE'
const POLICY_LABEL = 'See the Data Retention section of the Privacy Policy.'
const SETTINGS_PATH = '/app/settings/account'
const SETTINGS_LINK_CLASS = 'inline-flex min-h-11 items-center text-sm font-medium'
type DeletionUser = NonNullable<ReturnType<typeof useUser>['user']>

function accountEmail(user: DeletionUser | null | undefined): string | null {
  return user?.primaryEmailAddress?.emailAddress?.trim() || user?.emailAddresses?.[0]?.emailAddress?.trim() || null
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

type Feedback = { kind: 'error' | 'status'; text: string; userId: string | null }

function UnconfirmedDeletionMessage(): ReactNode {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  return (
    <section className="space-y-3 text-sm text-gray-700">
      <h2 ref={heading} tabIndex={-1} className="font-semibold text-gray-900">Deletion could not be confirmed</h2>
      <p role="alert">
        <span className="sr-only">Deletion could not be confirmed. </span>
        Check your internet connection and reload the Delete account page.
      </p>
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

function SettingsLink({ disabled = false }: { disabled?: boolean }): ReactNode {
  return disabled ? (
    <a role="link" aria-disabled="true" className={`${SETTINGS_LINK_CLASS} text-gray-500`}>
      Back to Account settings
    </a>
  ) : (
    <Link to={SETTINGS_PATH} className={`${SETTINGS_LINK_CLASS} text-blue-800 underline`}>
      Back to Account settings
    </Link>
  )
}

function SignedInDeleteAccountPage(): ReactNode {
  const { user } = useUser()
  const clerk = useClerk()
  const { logout } = useAuthActions()
  const deletionPending = useSessionExpiryStore((state) => state.deletionPending)
  const deletingUserId = useSessionExpiryStore((state) => state.deletingUserId)
  const confirmedDeletion = useSessionExpiryStore((state) => state.deletionConfirmation)
  const teardownInProgress = useSessionExpiryStore((state) => state.accountDeleted)
  const activeAttempt = useRef<{ userId: string; lifetime: AbortController } | null>(null)
  const confirmationOwner = useRef<{ userId: string; email: string } | null>(null)
  const displayedId = user?.id ?? null
  const email = accountEmail(user)
  const [confirmation, setConfirmation] = useState({ userId: displayedId, email, text: '' })
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [recovery, setRecovery] = useState<string | null>(null)
  const identityMatches = confirmation.userId === displayedId && confirmation.email === email
  if (!identityMatches) {
    setConfirmation({ userId: displayedId, email, text: '' })
  }
  const confirmationText = identityMatches ? confirmation.text : ''
  const confirmed = email !== null && confirmationText.trim().toUpperCase() === CONFIRMATION_WORD
  const busy = deletionPending && (displayedId === null || displayedId === deletingUserId)
  const visibleFeedback = feedback?.userId === displayedId ? feedback : null

  useEffect(() => {
    const unsubscribe = clerk.addListener(({ user: liveUser }) => {
      const id = liveUser?.id ?? null
      if (confirmationOwner.current?.userId !== id || confirmationOwner.current?.email !== accountEmail(liveUser)) {
        confirmationOwner.current = null
        setConfirmation((previous) => previous.text ? { ...previous, text: '' } : previous)
      }
      setFeedback((previous) => previous?.userId === id ? previous : null)
      setRecovery((previous) => id === null || previous === id ? previous : null)
    })
    return () => {
      unsubscribe()
      activeAttempt.current?.lifetime.abort()
    }
  }, [clerk])

  const verify = useReverification((sendDelete: () => Promise<void>) => sendDelete())

  function disarm(): void {
    confirmationOwner.current = null
    setConfirmation((previous) => ({ ...previous, text: '' }))
  }

  async function confirm(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!user) {
      setFeedback({ userId: null, kind: 'error', text: 'Could not read your signed-in account. Reload the page and try again.' })
      return
    }
    const expiry = useSessionExpiryStore.getState()
    if (!confirmed || !email || activeAttempt.current?.userId === user.id ||
        (expiry.deletionPending && expiry.deletingUserId === user.id) ||
        confirmationOwner.current?.userId !== user.id || confirmationOwner.current.email !== email ||
        clerk.user?.id !== user.id || accountEmail(clerk.user) !== email) return

    const targetId = user.id
    const lifetime = new AbortController()
    const attempt = { userId: targetId, lifetime }
    activeAttempt.current?.lifetime.abort()
    activeAttempt.current = attempt
    setFeedback(null)
    const ownsPage = (): boolean => activeAttempt.current === attempt && !lifetime.signal.aborted
    try {
      const outcome = await runDeletionAttempt({
        target: user, clerk, verify, pageLifetime: lifetime.signal,
        disarm: () => { if (ownsPage()) disarm() },
        showUnconfirmed: () => {
          if (!ownsPage()) return
          disarm()
          setRecovery(targetId)
        },
      })
      if (!ownsPage()) return
      setRecovery(null)
      const activeId = clerk.user?.id ?? null
      if (outcome.kind === 'taken-over') {
        if (activeId === null || activeId === targetId) return
        const outcomeText = outcome.result === 'deleted' ? `${email} was deleted.`
          : outcome.result === 'refused' ? `${email} was not deleted by this attempt.`
          : `Deletion of ${email} could not be confirmed.`
        const activeEmail = accountEmail(clerk.user)
        const accountText = activeEmail ? `You are now signed in as ${activeEmail}.` : 'This tab switched accounts during deletion.'
        setFeedback({ userId: activeId, kind: 'status', text: `${outcomeText} ${accountText}` })
      } else if (outcome.kind === 'failed' || outcome.kind === 'cancelled') {
        if (activeId !== null && activeId !== targetId) return
        if (outcome.disarm) disarm()
        setFeedback({ userId: activeId, kind: outcome.kind === 'failed' ? 'error' : 'status', text: outcome.message })
      }
    } catch {
      if (!ownsPage() || (clerk.user != null && clerk.user.id !== targetId)) return
      disarm()
      setRecovery(targetId)
    } finally {
      if (activeAttempt.current === attempt) activeAttempt.current = null
    }
  }

  const isForDisplayedAccount = (targetId: string | null): boolean =>
    (displayedId === null || displayedId === targetId) && (clerk.user == null || clerk.user.id === targetId)
  if (confirmedDeletion && isForDisplayedAccount(confirmedDeletion.userId)) {
    return <AccountDeletionNotice showLink={!teardownInProgress} />
  }
  if (recovery && isForDisplayedAccount(recovery)) {
    return <UnconfirmedDeletionMessage />
  }

  return (
    <>
      <section aria-label="Signed-in account" className="rounded-lg border border-gray-200 bg-white p-4 text-sm">
        <p className="text-gray-600">Signed in as</p>
        <p className="break-all font-semibold text-gray-900">{email ?? 'Email unavailable'}</p>
        {user && email
          ? <p className="mt-1 text-gray-600">Sign-in method: {signInMethods(user)}</p>
          : <p className="mt-1 text-gray-600">Reload the page if your email does not appear.</p>}
        <button
          type="button"
          onClick={logout}
          disabled={busy}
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
          {busy
            ? <a role="link" aria-disabled="true" className="font-medium text-gray-500">{POLICY_LABEL}</a>
            : <Link to="/privacy" className="font-medium text-blue-800 underline">{POLICY_LABEL}</Link>}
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
            if (!displayedId || !email) return
            confirmationOwner.current = { userId: displayedId, email }
            setConfirmation({ userId: displayedId, email, text: event.target.value })
          }}
          disabled={busy || !email}
          placeholder={CONFIRMATION_WORD}
          autoCapitalize="characters"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          className="block min-h-11 w-full rounded-lg border border-gray-300 px-3 text-base sm:max-w-xs"
        />
        <p role="alert" className={visibleFeedback?.kind === 'error' ? 'break-words rounded-lg bg-red-50 p-3 text-sm text-red-900' : 'sr-only'}>
          {visibleFeedback?.kind === 'error' ? visibleFeedback.text : ''}
        </p>
        <p role="status" className={visibleFeedback?.kind === 'status' ? 'break-words text-sm text-gray-700' : 'sr-only'}>
          {busy ? 'Deleting account...' : visibleFeedback?.kind === 'status' ? visibleFeedback.text : ''}
        </p>
        <button
          type="submit"
          disabled={!confirmed || busy}
          className="min-h-11 w-full rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:bg-red-300 sm:w-auto"
        >
          {busy ? 'Deleting account...' : 'Delete account'}
        </button>
      </form>
      <SettingsLink disabled={busy} />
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
            <SettingsLink />
          </>
        )
        : <SignedInDeleteAccountPage />}
    </main>
  )
}
