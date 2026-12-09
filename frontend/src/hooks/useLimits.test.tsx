/**
 * useLimits returns the page owner's limits while the owner's session is
 * expired. Clerk reports no user then, and without limits Note, Prompt, and
 * Bookmark replace their form with a spinner, which destroys the CodeMirror view.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { AuthStatusContext, type AuthStatus } from './useAuthStatus'
import { useLimits } from './useLimits'
import { createTestQueryClient } from '../queryClient'
import { api } from '../services/api'
import { setPageOwnerForTests } from '../utils/pageSession'
import type { UserLimits } from '../types'

vi.unmock('./useLimits')
vi.unmock('./useAuthStatus')

vi.mock('../services/api', () => ({ api: { get: vi.fn() } }))

const LIMITS = { tier: 'pro', max_title_length: 500 } as UserLimits

const SIGNED_IN: AuthStatus = {
  isAuthenticated: true, isLoading: false, error: null, userId: 'userA', userEmail: null,
}
const SIGNED_OUT: AuthStatus = {
  isAuthenticated: false, isLoading: false, error: null, userId: null, userEmail: null,
}

function renderLimits(initial: AuthStatus): {
  result: { current: ReturnType<typeof useLimits> }
  setStatus: (status: AuthStatus) => void
} {
  const queryClient = createTestQueryClient()
  let status = initial
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <AuthStatusContext.Provider value={status}>{children}</AuthStatusContext.Provider>
    </QueryClientProvider>
  )
  const { result, rerender } = renderHook(() => useLimits(), { wrapper })
  return {
    result,
    setStatus: (next) => {
      status = next
      rerender()
    },
  }
}

describe('useLimits', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset()
    vi.mocked(api.get).mockResolvedValue({ data: LIMITS })
  })

  it("keeps the owner's limits while the session is expired, and fetches once", async () => {
    setPageOwnerForTests('userA')
    const { result, setStatus } = renderLimits(SIGNED_IN)
    await waitFor(() => expect(result.current.limits).toEqual(LIMITS))

    setStatus(SIGNED_OUT)
    expect(result.current).toEqual({ limits: LIMITS, isLoading: false, error: null })

    setStatus(SIGNED_IN)
    expect(result.current).toEqual({ limits: LIMITS, isLoading: false, error: null })
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  it('returns no limits and sends nothing for a signed-out visitor on a page with no owner', () => {
    const { result } = renderLimits(SIGNED_OUT)

    expect(result.current).toEqual({ limits: undefined, isLoading: false, error: null })
    expect(api.get).not.toHaveBeenCalled()
  })
})
