import { describe, it, expect } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { DEV_USER_ID, setPageOwnerForTests } from '../utils/pageSession'
import { useOwnedLocationState, withPageOwner } from './useOwnedLocationState'

function readState(state: unknown): unknown {
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <MemoryRouter initialEntries={[{ pathname: '/app/notes/1', state }]}>{children}</MemoryRouter>
  )
  return renderHook(() => useOwnedLocationState<{ returnTo?: string }>(), { wrapper }).result.current
}

describe('navigation state stamped with the page owner', () => {
  it('stamps the current page owner', () => {
    setPageOwnerForTests('userA')
    expect(withPageOwner({ returnTo: '/app/content' })).toEqual({ returnTo: '/app/content', pageOwner: 'userA' })
  })

  it("returns the owner's state without the stamp", () => {
    setPageOwnerForTests('userA')
    expect(readState({ returnTo: '/app/content', pageOwner: 'userA' })).toEqual({ returnTo: '/app/content' })
  })

  it.each([
    { label: "another owner's stamp", owner: 'userB', state: { returnTo: '/app/content', pageOwner: 'userA' } },
    { label: 'no stamp', owner: 'userA', state: { returnTo: '/app/content' } },
    { label: 'a null stamp on an owned page', owner: 'userA', state: { returnTo: '/x', pageOwner: null } },
    { label: 'a null stamp on a page with no owner', owner: null, state: { returnTo: '/x', pageOwner: null } },
    { label: 'a stamp on a page with no owner', owner: null, state: { returnTo: '/app/content', pageOwner: 'userA' } },
    { label: 'no stamp on a page with no owner', owner: null, state: { returnTo: '/app/content' } },
    { label: 'a state that is not an object', owner: 'userA', state: 'userA' },
  ])('returns nothing for $label', ({ owner, state }) => {
    setPageOwnerForTests(owner)
    expect(readState(state)).toBeUndefined()
  })

  it.each(['userA', DEV_USER_ID])('reads back state that the helper stamped for owner %s', (owner) => {
    setPageOwnerForTests(owner)
    expect(readState(withPageOwner({ returnTo: '/app/content' }))).toEqual({ returnTo: '/app/content' })
  })
})
