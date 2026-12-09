/**
 * The per-filter content-type and sort choices in AllContent, with the real
 * stores. A filter ID in the URL that is not in this account's filter list,
 * such as another account's, must neither show nor change the choices stored
 * for that ID.
 */
import type { ReactElement } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, type RenderResult } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AllContent } from './AllContent'
import { GLOBAL_DEFAULT } from '../constants/sortOptions'
import { useContentTypeFilterStore } from '../stores/contentTypeFilterStore'
import { useUIPreferencesStore } from '../stores/uiPreferencesStore'
import type { ContentListResponse, ContentType } from '../types'

const mocks = vi.hoisted(() => ({
  filtersHasFetched: true,
  selectedTags: [] as string[],
}))

const EMPTY: ContentListResponse = { items: [], total: 0, offset: 0, limit: 20, has_more: false }

vi.mock('../hooks/useAIAvailability', () => ({
  useAIAvailability: () => ({ available: false, remainingPerDay: 0, limitPerDay: 0, resetsAt: null, isLoading: false, error: null }),
}))
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => vi.fn(),
}))
vi.mock('../hooks/useContentQuery', () => ({
  useContentQuery: () => ({ data: EMPTY, isLoading: false, isFetching: false, error: null, refetch: vi.fn() }),
}))
vi.mock('../hooks/useBookmarks', () => ({ useBookmarks: () => ({ trackBookmarkUsage: vi.fn() }) }))
vi.mock('../hooks/useBookmarkMutations', () => {
  const mutation = (): { mutateAsync: () => void; isPending: boolean } => ({ mutateAsync: vi.fn(), isPending: false })
  return {
    useDeleteBookmark: mutation, useRestoreBookmark: mutation, useArchiveBookmark: mutation,
    useUnarchiveBookmark: mutation, useUpdateBookmark: mutation,
  }
})
vi.mock('../hooks/useNoteMutations', () => {
  const mutation = (): { mutateAsync: () => void; isPending: boolean } => ({ mutateAsync: vi.fn(), isPending: false })
  return {
    useCreateNote: mutation, useUpdateNote: mutation, useDeleteNote: mutation,
    useRestoreNote: mutation, useArchiveNote: mutation, useUnarchiveNote: mutation,
  }
})
vi.mock('../hooks/usePromptMutations', () => {
  const mutation = (): { mutateAsync: () => void; isPending: boolean } => ({ mutateAsync: vi.fn(), isPending: false })
  return {
    useCreatePrompt: mutation, useUpdatePrompt: mutation, useDeletePrompt: mutation,
    useRestorePrompt: mutation, useArchivePrompt: mutation, useUnarchivePrompt: mutation,
  }
})
vi.mock('../hooks/useKeyboardShortcuts', () => ({ useKeyboardShortcuts: () => {} }))
vi.mock('../hooks/useDebouncedValue', () => ({ useDebouncedValue: (value: string) => value }))
vi.mock('../stores/tagsStore', () => ({ useTagsStore: () => ({ tags: [] }) }))
vi.mock('../stores/tagFilterStore', () => ({
  useTagFilterStore: () => ({
    getSelectedTags: () => mocks.selectedTags,
    getTagMatch: () => 'all' as const,
    addTag: vi.fn(),
    removeTag: vi.fn(),
    setTagMatch: vi.fn(),
    clearFilters: vi.fn(),
  }),
}))
// Before the first fetch the real store holds no filters, so the list is empty until it arrives.
vi.mock('../stores/filtersStore', () => ({
  useFiltersStore: () => ({
    filters: mocks.filtersHasFetched
      ? [{
          id: 'own-filter',
          name: 'Mixed',
          content_types: ['bookmark', 'note'],
          filter_expression: { groups: [], group_operator: 'OR' },
          default_sort_by: null,
          default_sort_ascending: null,
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2024-01-01T00:00:00Z',
        }]
      : [],
    hasFetched: mocks.filtersHasFetched,
  }),
}))

const OTHER = 'other-accounts-filter'
const OWN = 'own-filter'

function contentAt(path: string): ReactElement {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/content" element={<AllContent />} />
        <Route path="/app/content/filters/:filterId" element={<AllContent />} />
      </Routes>
    </MemoryRouter>
  )
}

function renderFilter(filterId: string): RenderResult {
  return render(contentAt(`/app/content/filters/${filterId}`))
}

function sortSelect(): HTMLSelectElement {
  const select = document.querySelector('select')
  if (!select) throw new Error('No sort control')
  return select
}

function chip(name: RegExp): HTMLElement {
  return screen.getByRole('button', { name })
}

function storeChoices(filterId: string, types: ContentType[]): void {
  useContentTypeFilterStore.setState({ selectedTypes: { [`filter:${filterId}`]: types } })
  useUIPreferencesStore.setState({ sortOverrides: { [`list:${filterId}`]: { sortBy: 'title', sortOrder: 'asc' } } })
}

function storedChoices(filterId: string): { types: ContentType[] | undefined; sort: unknown } {
  return {
    types: useContentTypeFilterStore.getState().selectedTypes[`filter:${filterId}`],
    sort: useUIPreferencesStore.getState().sortOverrides[`list:${filterId}`],
  }
}

/** The two stores' entries as written to localStorage. */
function persistedChoices(): (string | null)[] {
  return [localStorage.getItem('content-type-filter'), localStorage.getItem('ui-preferences')]
}

const CHIP_NAMES = [/bookmarks/i, /notes/i, /prompts/i]

describe("AllContent's per-filter choices", () => {
  beforeEach(() => {
    mocks.filtersHasFetched = true
    mocks.selectedTags = []
    useContentTypeFilterStore.setState({ selectedTypes: {} })
    useUIPreferencesStore.setState({ sortOverrides: {} })
  })

  describe('on a filter the account does not have', () => {
    it('shows the default content types and sort even when choices are stored for that ID', () => {
      storeChoices(OTHER, ['note'])

      renderFilter(OTHER)

      expect(screen.getByText('Filter not found')).toBeInTheDocument()
      expect(sortSelect()).toHaveValue(`${GLOBAL_DEFAULT.sortBy}-${GLOBAL_DEFAULT.sortOrder}`)
      for (const name of [/bookmarks/i, /notes/i, /prompts/i]) {
        expect(chip(name)).toHaveAttribute('aria-pressed', 'true')
      }
    })

    it('leaves the stored choices for that ID unchanged when the sort is changed or the filters are reset', () => {
      storeChoices(OTHER, ['note'])
      const before = storedChoices(OTHER)
      // A selected tag turns the reset control on.
      mocks.selectedTags = ['python']
      renderFilter(OTHER)

      fireEvent.change(sortSelect(), { target: { value: 'created_at-asc' } })
      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))

      expect(storedChoices(OTHER)).toEqual(before)
    })

    it('disables the sort control and every chip, and a click on them stores nothing', async () => {
      storeChoices(OTHER, ['note'])
      const before = storedChoices(OTHER)
      const persistedBefore = persistedChoices()
      const user = userEvent.setup()
      renderFilter(OTHER)

      expect(sortSelect()).toBeDisabled()
      for (const name of CHIP_NAMES) {
        expect(chip(name)).toBeDisabled()
        await user.click(chip(name))
        expect(chip(name)).toHaveAttribute('aria-pressed', 'true')
      }
      await user.click(sortSelect())

      expect(sortSelect()).toHaveValue(`${GLOBAL_DEFAULT.sortBy}-${GLOBAL_DEFAULT.sortOrder}`)
      expect(storedChoices(OTHER)).toEqual(before)
      expect(persistedChoices()).toEqual(persistedBefore)
    })
  })

  describe("on the account's own filter, opened by its URL before the filter list arrives", () => {
    it('shows the default sort with the control disabled and no chips, then the stored choices with the controls enabled', () => {
      storeChoices(OWN, ['note'])
      mocks.filtersHasFetched = false

      const { rerender } = renderFilter(OWN)

      expect(sortSelect()).toBeDisabled()
      expect(sortSelect()).toHaveValue(`${GLOBAL_DEFAULT.sortBy}-${GLOBAL_DEFAULT.sortOrder}`)
      expect(screen.queryByRole('button', { name: /notes/i })).not.toBeInTheDocument()

      mocks.filtersHasFetched = true
      rerender(contentAt(`/app/content/filters/${OWN}`))

      expect(sortSelect()).toBeEnabled()
      expect(sortSelect()).toHaveValue('title-asc')
      expect(chip(/notes/i)).toHaveAttribute('aria-pressed', 'true')
      expect(chip(/bookmarks/i)).toBeEnabled()
    })
  })

  describe('controls that can store a choice', () => {
    it('are enabled on the All content page', () => {
      render(contentAt('/app/content'))

      expect(sortSelect()).toBeEnabled()
      for (const name of CHIP_NAMES) expect(chip(name)).toBeEnabled()
    })

    it("are enabled on the account's own loaded filter", () => {
      renderFilter(OWN)

      expect(sortSelect()).toBeEnabled()
      expect(chip(/bookmarks/i)).toBeEnabled()
      expect(chip(/notes/i)).toBeEnabled()
    })
  })

  describe("on the account's own filter", () => {
    it('shows the stored choices', () => {
      storeChoices(OWN, ['note'])

      renderFilter(OWN)

      expect(sortSelect()).toHaveValue('title-asc')
      expect(chip(/notes/i)).toHaveAttribute('aria-pressed', 'true')
      expect(chip(/bookmarks/i)).toHaveAttribute('aria-pressed', 'false')
    })

    it('stores what the controls choose, and the reset clears it', () => {
      renderFilter(OWN)

      fireEvent.click(chip(/bookmarks/i))
      fireEvent.change(sortSelect(), { target: { value: 'created_at-asc' } })

      expect(storedChoices(OWN)).toEqual({ types: ['note'], sort: { sortBy: 'created_at', sortOrder: 'asc' } })

      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))

      expect(storedChoices(OWN)).toEqual({ types: undefined, sort: undefined })
    })
  })
})
