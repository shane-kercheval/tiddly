/**
 * Tests for Sidebar behavior including optimistic updates.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { useRef, useEffect } from 'react'

// Mock the stores before importing Sidebar
const mockDeleteFilter = vi.fn()
const mockFetchSidebar = vi.fn()
const mockUpdateSidebar = vi.fn()
const mockSetSidebarOptimistic = vi.fn()
const mockRollbackSidebar = vi.fn()

vi.mock('../../stores/filtersStore', () => ({
  useFiltersStore: (selector: (state: Record<string, unknown>) => unknown) => {
    const state = {
      filters: [{
        id: '5',
        name: 'Test Filter',
        content_types: ['bookmark'],
        filter_expression: { groups: [{ tags: ['work', 'urgent'], operator: 'AND' }], group_operator: 'OR' },
        default_sort_by: null,
        default_sort_ascending: null,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
      }],
      deleteFilter: mockDeleteFilter,
      createFilter: vi.fn(),
      updateFilter: vi.fn(),
      fetchFilters: vi.fn(),
    }
    return selector(state)
  },
}))

vi.mock('../../stores/settingsStore', () => ({
  useSettingsStore: Object.assign(
    (selector: (state: Record<string, unknown>) => unknown) => {
      const state = {
        sidebar: {
          version: 1,
          items: [
            { type: 'builtin', key: 'command-palette', name: 'Command Palette' },
            { type: 'builtin', key: 'all', name: 'All Content' },
            { type: 'filter', id: '5', name: 'Test Filter', content_types: ['bookmark'] },
          ],
        },
        fetchSidebar: mockFetchSidebar,
        updateSidebar: mockUpdateSidebar,
        setSidebarOptimistic: mockSetSidebarOptimistic,
        rollbackSidebar: mockRollbackSidebar,
      }
      return selector(state)
    },
    // Add getState for direct store access in handleCreateFilter
    {
      getState: () => ({
        sidebar: {
          version: 1,
          items: [
            { type: 'builtin', key: 'command-palette', name: 'Command Palette' },
            { type: 'builtin', key: 'all', name: 'All Content' },
            { type: 'filter', id: '5', name: 'Test Filter', content_types: ['bookmark'] },
          ],
        },
      }),
    }
  ),
}))

vi.mock('../../stores/tagsStore', () => ({
  useTagsStore: (selector: (state: Record<string, unknown>) => unknown) => {
    const state = {
      tags: [],
    }
    return selector(state)
  },
}))

const mockSidebarStoreState = vi.hoisted(() => ({
  current: {
    isCollapsed: false,
    expandedSections: [] as string[],
  },
}))

vi.mock('../../stores/sidebarStore', () => ({
  useSidebarStore: (selector: (state: Record<string, unknown>) => unknown) => {
    const state = {
      isCollapsed: mockSidebarStoreState.current.isCollapsed,
      isMobileOpen: false,
      expandedSections: mockSidebarStoreState.current.expandedSections,
      toggleSection: vi.fn(),
      toggleCollapse: vi.fn(),
      toggleMobile: vi.fn(),
      closeMobile: vi.fn(),
      isGroupCollapsed: () => false,
      toggleGroup: vi.fn(),
    }
    return typeof selector === 'function' ? selector(state) : state
  },
}))

vi.mock('../../queryClient', () => ({
  queryClient: {
    invalidateQueries: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('../../utils/invalidateFilterQueries', () => ({
  invalidateFilterQueries: vi.fn().mockResolvedValue(undefined),
}))

// Import after mocks are set up
import { Sidebar } from './Sidebar'
import { setPageOwnerForTests } from '../../utils/pageSession'

// Helper component to observe path changes
function PathObserver({
  onPathChange,
  onLocationChange,
}: {
  onPathChange?: (path: string) => void
  onLocationChange?: (location: ReturnType<typeof useLocation>) => void
}): null {
  const location = useLocation()
  const prevPathRef = useRef(location.pathname)
  const prevSearchRef = useRef(location.search)

  useEffect(() => {
    const pathChanged = location.pathname !== prevPathRef.current
    const searchChanged = location.search !== prevSearchRef.current

    if (pathChanged) {
      prevPathRef.current = location.pathname
      onPathChange?.(location.pathname)
    }

    if (pathChanged || searchChanged) {
      prevSearchRef.current = location.search
      onLocationChange?.(location)
    }
  }, [location, location.pathname, location.search, location.state, onPathChange, onLocationChange])

  return null
}

function createWrapper(
  initialEntries: string[],
  onPathChange?: (path: string) => void,
  onLocationChange?: (location: ReturnType<typeof useLocation>) => void
) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={initialEntries}>
        {(onPathChange || onLocationChange) && (
          <PathObserver onPathChange={onPathChange} onLocationChange={onLocationChange} />
        )}
        {children}
      </MemoryRouter>
    )
  }
}

describe('Sidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDeleteFilter.mockResolvedValue(undefined)
    mockFetchSidebar.mockResolvedValue(undefined)
    mockUpdateSidebar.mockResolvedValue(undefined)
    mockSidebarStoreState.current.isCollapsed = false
    mockSidebarStoreState.current.expandedSections = []
  })

  describe('command palette', () => {
    it('renders Command Palette as a draggable sidebar item', () => {
      const mockOnOpenPalette = vi.fn()

      render(<Sidebar onOpenPalette={mockOnOpenPalette} />, {
        wrapper: createWrapper(['/app/content']),
      })

      // Should render as a button (not a link) with the label
      const paletteText = screen.getAllByText('Command Palette')
      expect(paletteText.length).toBeGreaterThan(0)
    })

    it('calls onOpenPalette when Command Palette is clicked', async () => {
      const user = userEvent.setup()
      const mockOnOpenPalette = vi.fn()

      render(<Sidebar onOpenPalette={mockOnOpenPalette} />, {
        wrapper: createWrapper(['/app/content']),
      })

      // Find the button containing "Command Palette" text
      const paletteButtons = screen.getAllByText('Command Palette')
      // Click the closest button ancestor
      await user.click(paletteButtons[0].closest('button')!)

      expect(mockOnOpenPalette).toHaveBeenCalledOnce()
    })

    it('displays keyboard shortcut badge on Mac', () => {
      const platformSpy = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
      const mockOnOpenPalette = vi.fn()

      render(<Sidebar onOpenPalette={mockOnOpenPalette} />, {
        wrapper: createWrapper(['/app/content']),
      })

      const shortcuts = screen.getAllByText('⌘⇧P')
      expect(shortcuts.length).toBeGreaterThan(0)
      platformSpy.mockRestore()
    })

    it('displays keyboard shortcut badge on Windows', () => {
      const platformSpy = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
      const mockOnOpenPalette = vi.fn()

      render(<Sidebar onOpenPalette={mockOnOpenPalette} />, {
        wrapper: createWrapper(['/app/content']),
      })

      const shortcuts = screen.getAllByText('Ctrl+Shift+P')
      expect(shortcuts.length).toBeGreaterThan(0)
      platformSpy.mockRestore()
    })
  })

  describe('delete filter navigation', () => {
    it('should navigate to /app/content when deleting the currently viewed filter', async () => {
      const user = userEvent.setup()
      const pathChanges: string[] = []

      // Start with path-based route /app/content/filters/5 (viewing the filter we're about to delete)
      render(<Sidebar />, {
        wrapper: createWrapper(['/app/content/filters/5'], (path) => {
          pathChanges.push(path)
        }),
      })

      // Find the delete buttons (there are 2: mobile and desktop sidebars)
      const deleteButtons = screen.getAllByRole('button', { name: 'Delete filter' })
      expect(deleteButtons.length).toBeGreaterThan(0)

      // Use the first one (desktop sidebar)
      await user.click(deleteButtons[0])

      // Second click - confirms delete
      const confirmButtons = screen.getAllByRole('button', { name: 'Click again to confirm' })
      await user.click(confirmButtons[0])

      // Wait for delete to complete
      await waitFor(() => {
        expect(mockDeleteFilter).toHaveBeenCalledWith('5')
      })

      // Verify navigated to /app/content (the "All" route)
      // Navigation happens after successful deletion (sidebar update is optimistic, navigation is not)
      await waitFor(() => {
        expect(pathChanges).toContain('/app/content')
      })
    })

    it('should NOT navigate when deleting a filter that is not currently viewed', async () => {
      const user = userEvent.setup()
      const pathChanges: string[] = []

      // Start at /app/content (All view, NOT viewing filter:5)
      render(<Sidebar />, {
        wrapper: createWrapper(['/app/content'], (path) => {
          pathChanges.push(path)
        }),
      })

      // Find the delete buttons
      const deleteButtons = screen.getAllByRole('button', { name: 'Delete filter' })

      // First click - shows confirmation
      await user.click(deleteButtons[0])

      // Second click - confirms delete
      const confirmButtons = screen.getAllByRole('button', { name: 'Click again to confirm' })
      await user.click(confirmButtons[0])

      // Wait for delete to complete
      await waitFor(() => {
        expect(mockDeleteFilter).toHaveBeenCalledWith('5')
      })

      // Path should NOT have changed since we weren't viewing filter:5
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(pathChanges.length).toBe(0)
    })

    it('should NOT navigate away when delete fails while viewing the filter', async () => {
      const user = userEvent.setup()
      const pathChanges: string[] = []

      // Make delete fail
      mockDeleteFilter.mockRejectedValue(new Error('API error'))

      // Start viewing filter:5
      render(<Sidebar />, {
        wrapper: createWrapper(['/app/content/filters/5'], (path) => {
          pathChanges.push(path)
        }),
      })

      // Find the delete buttons
      const deleteButtons = screen.getAllByRole('button', { name: 'Delete filter' })
      await user.click(deleteButtons[0])

      // Second click - confirms delete
      const confirmButtons = screen.getAllByRole('button', { name: 'Click again to confirm' })
      await user.click(confirmButtons[0])

      // Wait for delete attempt and rollback
      await waitFor(() => {
        expect(mockDeleteFilter).toHaveBeenCalledWith('5')
      })

      await waitFor(() => {
        expect(mockRollbackSidebar).toHaveBeenCalled()
      })

      // User should NOT have been navigated away - they stay on the filter page
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(pathChanges.length).toBe(0)
    })
  })

  describe('quick add navigation', () => {
    it('uses the current filter route when adding a bookmark from a filter view', async () => {
      const user = userEvent.setup()
      const locations: ReturnType<typeof useLocation>[] = []
      setPageOwnerForTests('userA')

      render(<Sidebar />, {
        wrapper: createWrapper(['/app/content/filters/5?foo=bar'], undefined, (location) => {
          locations.push(location)
        }),
      })

      const bookmarkButtons = screen.getAllByRole('button', { name: 'New Bookmark' })
      await user.click(bookmarkButtons[0])

      await waitFor(() => {
        const lastLocation = locations[locations.length - 1]
        expect(lastLocation?.pathname).toBe('/app/bookmarks/new')
        expect(lastLocation?.state).toMatchObject({
          returnTo: '/app/content/filters/5?foo=bar',
          initialTags: ['work', 'urgent'],
          pageOwner: 'userA',
        })
      })
    })

    it('passes filter tags when creating a note from a filter view', async () => {
      const user = userEvent.setup()
      const locations: ReturnType<typeof useLocation>[] = []
      setPageOwnerForTests('userA')

      render(<Sidebar />, {
        wrapper: createWrapper(['/app/content/filters/5'], undefined, (location) => {
          locations.push(location)
        }),
      })

      const noteButtons = screen.getAllByRole('button', { name: 'New Note' })
      await user.click(noteButtons[0])

      await waitFor(() => {
        const lastLocation = locations[locations.length - 1]
        expect(lastLocation?.pathname).toBe('/app/notes/new')
        expect(lastLocation?.state).toMatchObject({
          returnTo: '/app/content/filters/5',
          initialTags: ['work', 'urgent'],
          pageOwner: 'userA',
        })
      })
    })
  })

  describe('optimistic updates', () => {
    describe('create collection', () => {
      it('calls setSidebarOptimistic before updateSidebar', async () => {
        const user = userEvent.setup()
        const callOrder: string[] = []

        mockSetSidebarOptimistic.mockImplementation(() => {
          callOrder.push('setSidebarOptimistic')
        })
        mockUpdateSidebar.mockImplementation(() => {
          callOrder.push('updateSidebar')
          return Promise.resolve(undefined)
        })

        render(<Sidebar />, {
          wrapper: createWrapper(['/app/content']),
        })

        // Click the "Collection" button to open the modal
        const collectionButtons = screen.getAllByRole('button', { name: 'New Collection' })
        await user.click(collectionButtons[0])

        // Fill in the collection name in the modal
        const nameInput = screen.getByLabelText('Collection Name')
        await user.type(nameInput, 'My New Collection')

        // Submit the modal
        const createButton = screen.getByRole('button', { name: 'Create Collection' })
        await user.click(createButton)

        await waitFor(() => {
          expect(mockSetSidebarOptimistic).toHaveBeenCalled()
        })

        await waitFor(() => {
          expect(mockUpdateSidebar).toHaveBeenCalled()
        })

        // Verify optimistic update happens before API call
        expect(callOrder).toEqual(['setSidebarOptimistic', 'updateSidebar'])
      })

      it('calls setSidebarOptimistic with new collection at the beginning', async () => {
        const user = userEvent.setup()

        render(<Sidebar />, {
          wrapper: createWrapper(['/app/content']),
        })

        // Click the "Collection" button to open the modal
        const collectionButtons = screen.getAllByRole('button', { name: 'New Collection' })
        await user.click(collectionButtons[0])

        // Fill in the collection name in the modal
        const nameInput = screen.getByLabelText('Collection Name')
        await user.type(nameInput, 'My New Collection')

        // Submit the modal
        const createButton = screen.getByRole('button', { name: 'Create Collection' })
        await user.click(createButton)

        await waitFor(() => {
          expect(mockSetSidebarOptimistic).toHaveBeenCalled()
        })

        // Verify the new collection is added to the front
        const optimisticItems = mockSetSidebarOptimistic.mock.calls[0][0]
        expect(optimisticItems[0].type).toBe('collection')
        expect(optimisticItems[0].name).toBe('My New Collection')
        expect(optimisticItems[0].items).toEqual([])
      })

      it('calls rollbackSidebar when updateSidebar fails', async () => {
        const user = userEvent.setup()

        mockUpdateSidebar.mockRejectedValue(new Error('API error'))

        render(<Sidebar />, {
          wrapper: createWrapper(['/app/content']),
        })

        // Click the "Collection" button to open the modal
        const collectionButtons = screen.getAllByRole('button', { name: 'New Collection' })
        await user.click(collectionButtons[0])

        // Fill in the collection name in the modal
        const nameInput = screen.getByLabelText('Collection Name')
        await user.type(nameInput, 'My New Collection')

        // Submit the modal
        const createButton = screen.getByRole('button', { name: 'Create Collection' })
        await user.click(createButton)

        await waitFor(() => {
          expect(mockRollbackSidebar).toHaveBeenCalled()
        })
      })
    })

    describe('delete filter', () => {
      it('calls setSidebarOptimistic before deleteFilter API call', async () => {
        const user = userEvent.setup()
        const callOrder: string[] = []

        mockSetSidebarOptimistic.mockImplementation(() => {
          callOrder.push('setSidebarOptimistic')
        })
        mockDeleteFilter.mockImplementation(() => {
          callOrder.push('deleteFilter')
          return Promise.resolve(undefined)
        })

        render(<Sidebar />, {
          wrapper: createWrapper(['/app/content']),
        })

        // Find the delete buttons
        const deleteButtons = screen.getAllByRole('button', { name: 'Delete filter' })
        await user.click(deleteButtons[0])

        // Second click - confirms delete
        const confirmButtons = screen.getAllByRole('button', { name: 'Click again to confirm' })
        await user.click(confirmButtons[0])

        await waitFor(() => {
          expect(mockSetSidebarOptimistic).toHaveBeenCalled()
        })

        await waitFor(() => {
          expect(mockDeleteFilter).toHaveBeenCalled()
        })

        // Verify optimistic update happens before API call
        expect(callOrder).toEqual(['setSidebarOptimistic', 'deleteFilter'])
      })

      it('calls setSidebarOptimistic with filter removed', async () => {
        const user = userEvent.setup()

        render(<Sidebar />, {
          wrapper: createWrapper(['/app/content']),
        })

        const deleteButtons = screen.getAllByRole('button', { name: 'Delete filter' })
        await user.click(deleteButtons[0])

        const confirmButtons = screen.getAllByRole('button', { name: 'Click again to confirm' })
        await user.click(confirmButtons[0])

        await waitFor(() => {
          expect(mockSetSidebarOptimistic).toHaveBeenCalled()
        })

        // Verify the filter is removed from sidebar
        const optimisticItems = mockSetSidebarOptimistic.mock.calls[0][0]
        const filterItem = optimisticItems.find(
          (item: { type: string; id?: number }) => item.type === 'filter' && item.id === 5
        )
        expect(filterItem).toBeUndefined()
      })

      it('calls rollbackSidebar when deleteFilter fails', async () => {
        const user = userEvent.setup()

        mockDeleteFilter.mockRejectedValue(new Error('API error'))

        render(<Sidebar />, {
          wrapper: createWrapper(['/app/content']),
        })

        const deleteButtons = screen.getAllByRole('button', { name: 'Delete filter' })
        await user.click(deleteButtons[0])

        const confirmButtons = screen.getAllByRole('button', { name: 'Click again to confirm' })
        await user.click(confirmButtons[0])

        await waitFor(() => {
          expect(mockRollbackSidebar).toHaveBeenCalled()
        })
      })
    })
  })

  describe('Chrome Extension shortcut', () => {
    beforeEach(() => {
      mockSidebarStoreState.current.expandedSections = ['settings']
    })

    it('renders a Chrome Extension link pointing at /docs/extensions/chrome', () => {
      render(<Sidebar />, { wrapper: createWrapper(['/app/content']) })

      const links = screen.getAllByRole('link').filter(
        (l) => l.getAttribute('href') === '/docs/extensions/chrome'
      )
      expect(links.length).toBeGreaterThan(0)
      expect(links[0]).toHaveAttribute('target', '_blank')
      expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer')
      expect(links[0].textContent).toContain('Chrome Extension')
    })

    it('is positioned immediately after the Docs link in the settings section', () => {
      render(<Sidebar />, { wrapper: createWrapper(['/app/content']) })

      const allLinks = screen.getAllByRole('link')
      const docsIdx = allLinks.findIndex((l) => l.getAttribute('href') === '/docs')
      const chromeIdx = allLinks.findIndex(
        (l) => l.getAttribute('href') === '/docs/extensions/chrome'
      )
      expect(docsIdx).toBeGreaterThanOrEqual(0)
      expect(chromeIdx).toBe(docsIdx + 1)
    })
  })
})
