/**
 * Tests for useReturnNavigation hook.
 *
 * Covers navigateBack() routing with/without returnTo, state forwarding
 * (stripping returnTo while passing through extra state), and createReturnState().
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useReturnNavigation } from './useReturnNavigation'
import { withPageOwner } from './useOwnedLocationState'
import { setPageOwnerForTests } from '../utils/pageSession'

// Mock react-router-dom
const mockNavigate = vi.fn()
let mockLocation: { pathname: string; search: string; state: unknown } = {
  pathname: '/app/notes/1',
  search: '',
  state: null,
}

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => mockLocation,
}))

describe('useReturnNavigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockLocation = { pathname: '/app/notes/1', search: '', state: null }
    setPageOwnerForTests('userA')
  })

  describe('navigateBack', () => {
    it('navigates to returnTo URL when present', () => {
      mockLocation.state = withPageOwner({ returnTo: '/app/content?q=test' })
      const { result } = renderHook(() => useReturnNavigation())

      act(() => result.current.navigateBack())

      expect(mockNavigate).toHaveBeenCalledWith('/app/content?q=test')
    })

    it('falls back to /app/content when no returnTo', () => {
      mockLocation.state = null
      const { result } = renderHook(() => useReturnNavigation())

      act(() => result.current.navigateBack())

      expect(mockNavigate).toHaveBeenCalledWith('/app/content')
    })

    it('forwards extra state while stripping returnTo', () => {
      mockLocation.state = withPageOwner({
        returnTo: '/app/content',
        selectedContentIndex: 3,
      })
      const { result } = renderHook(() => useReturnNavigation())

      act(() => result.current.navigateBack())

      expect(mockNavigate).toHaveBeenCalledWith('/app/content', {
        state: { selectedContentIndex: 3, pageOwner: 'userA' },
      })
    })

    it("ignores a returnTo that another account stamped", () => {
      mockLocation.state = { returnTo: '/app/content?q=secret', selectedContentIndex: 3, pageOwner: 'userB' }
      const { result } = renderHook(() => useReturnNavigation())

      act(() => result.current.navigateBack())

      expect(mockNavigate).toHaveBeenCalledWith('/app/content')
    })

    it('passes no state when only returnTo is present', () => {
      mockLocation.state = withPageOwner({ returnTo: '/app/content' })
      const { result } = renderHook(() => useReturnNavigation())

      act(() => result.current.navigateBack())

      expect(mockNavigate).toHaveBeenCalledWith('/app/content')
    })
  })

  describe('createReturnState', () => {
    it('returns state with current pathname and search, stamped with the page owner', () => {
      mockLocation.pathname = '/app/content'
      mockLocation.search = '?q=hello'
      const { result } = renderHook(() => useReturnNavigation())

      expect(result.current.createReturnState()).toEqual({
        returnTo: '/app/content?q=hello',
        pageOwner: 'userA',
      })
    })

    it('returns state with pathname only when no search', () => {
      mockLocation.pathname = '/app/content'
      mockLocation.search = ''
      const { result } = renderHook(() => useReturnNavigation())

      expect(result.current.createReturnState()).toEqual({
        returnTo: '/app/content',
        pageOwner: 'userA',
      })
    })

    it('adds the extra state inside the stamp', () => {
      mockLocation.pathname = '/app/content'
      const { result } = renderHook(() => useReturnNavigation())

      expect(result.current.createReturnState({ selectedContentIndex: 2 })).toEqual({
        returnTo: '/app/content',
        selectedContentIndex: 2,
        pageOwner: 'userA',
      })
    })

    it('returns state the detail page reads back without wrapping', () => {
      mockLocation.pathname = '/app/content'
      mockLocation.search = '?q=hello'
      const list = renderHook(() => useReturnNavigation())
      const state = list.result.current.createReturnState({ selectedContentIndex: 2 })

      mockLocation = { pathname: '/app/notes/1', search: '', state }
      const detail = renderHook(() => useReturnNavigation())
      act(() => detail.result.current.navigateBack())

      expect(mockNavigate).toHaveBeenCalledWith('/app/content?q=hello', {
        state: { selectedContentIndex: 2, pageOwner: 'userA' },
      })
    })
  })
})
