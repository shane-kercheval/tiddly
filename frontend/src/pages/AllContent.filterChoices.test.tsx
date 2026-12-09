/**
 * The per-filter content-type and sort choices in AllContent, with the real
 * stores. A filter ID in the URL that is not in this account's filter list,
 * such as another account's, must neither show nor change the choices stored
 * for that ID.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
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
vi.mock('../stores/filtersStore', () => ({
  useFiltersStore: () => ({
    filters: [{
      id: 'own-filter',
      name: 'Mixed',
      content_types: ['bookmark', 'note'],
      filter_expression: { groups: [], group_operator: 'OR' },
      default_sort_by: null,
      default_sort_ascending: null,
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2024-01-01T00:00:00Z',
    }],
    hasFetched: mocks.filtersHasFetched,
  }),
}))

const OTHER = 'other-accounts-filter'
const OWN = 'own-filter'

function renderFilter(filterId: string): void {
  render(
    <MemoryRouter initialEntries={[`/app/content/filters/${filterId}`]}>
      <Routes>
        <Route path="/app/content/filters/:filterId" element={<AllContent />} />
      </Routes>
    </MemoryRouter>,
  )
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

    it('leaves the stored choices for that ID unchanged when a content type is toggled, the sort is changed, or the filters are reset', () => {
      storeChoices(OTHER, ['note'])
      const before = storedChoices(OTHER)
      // A selected tag turns the reset control on.
      mocks.selectedTags = ['python']
      renderFilter(OTHER)

      fireEvent.click(chip(/bookmarks/i))
      fireEvent.change(sortSelect(), { target: { value: 'created_at-asc' } })
      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))

      expect(storedChoices(OTHER)).toEqual(before)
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
