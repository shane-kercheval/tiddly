import { createContext, useContext } from 'react'

export interface LoginOptions {
  /** Which screen the provider opens first. Defaults to 'login'. */
  mode?: 'login' | 'signup'
  /**
   * Post-login destination inside the app (`/app` or `/app/...`). Sanitized in
   * AuthProvider (`toSafeReturnTo`, falling back to `/app/content`); omit to
   * use Clerk's default post-login redirect (`/` -> `/app/content`).
   */
  returnTo?: string
}

/**
 * Auth actions carried through the provider seam. Components call these
 * instead of the auth-provider SDK, so a provider swap touches only
 * AuthProvider.tsx (enforced by the no-restricted-imports lint rule).
 */
export interface AuthActions {
  login: (options?: LoginOptions) => void
  logout: () => void
}

export const AuthActionsContext = createContext<AuthActions | null>(null)

export function useAuthActions(): AuthActions {
  const context = useContext(AuthActionsContext)
  if (!context) {
    throw new Error('useAuthActions must be used within AuthProvider')
  }
  return context
}
