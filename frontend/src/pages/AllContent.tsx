/**
 * AllContent page - unified view for all content types (bookmarks + notes + prompts).
 *
 * This is the main content page for the app, handling:
 * - All, Archived, Trash views
 * - Custom filters (any content types)
 * - Bookmark add/edit navigation
 * - Note/Prompt navigation with proper return state
 */
import { useCallback, useRef, useMemo, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useContentQuery } from '../hooks/useContentQuery'
import { useContentView } from '../hooks/useContentView'
import { useContentUrlParams } from '../hooks/useContentUrlParams'
import { useReturnNavigation } from '../hooks/useReturnNavigation'
import { useOwnedLocationState } from '../hooks/useOwnedLocationState'
import { useBookmarks } from '../hooks/useBookmarks'
import {
  useDeleteBookmark,
  useRestoreBookmark,
  useArchiveBookmark,
  useUnarchiveBookmark,
  useUpdateBookmark,
} from '../hooks/useBookmarkMutations'
import {
  useDeleteNote,
  useRestoreNote,
  useArchiveNote,
  useUnarchiveNote,
  useUpdateNote,
} from '../hooks/useNoteMutations'
import {
  useDeletePrompt,
  useRestorePrompt,
  useArchivePrompt,
  useUnarchivePrompt,
  useUpdatePrompt,
} from '../hooks/usePromptMutations'
import { useGlobalShortcuts } from '../shortcuts/useGlobalShortcuts'
import { usePasteUrlHandler } from '../shortcuts/usePasteUrlHandler'
import type { ShortcutId } from '../shortcuts/registry'
import { useListKeyboardNavigation } from '../hooks/useListKeyboardNavigation'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { useEffectiveSort, getViewKey } from '../hooks/useEffectiveSort'
import { useTagsStore } from '../stores/tagsStore'
import { useTagFilterStore } from '../stores/tagFilterStore'
import { useUIPreferencesStore } from '../stores/uiPreferencesStore'
import { useContentTypeFilterStore } from '../stores/contentTypeFilterStore'
import { useFiltersStore } from '../stores/filtersStore'
import { usePageTitle } from '../hooks/usePageTitle'
import type { PageSize } from '../stores/uiPreferencesStore'
import type { SortByOption } from '../constants/sortOptions'
import { BookmarkCard } from '../components/BookmarkCard'
import { NoteCard } from '../components/NoteCard'
import { PromptCard } from '../components/PromptCard'
import { AgentPromptCard } from '../components/AgentPromptCard'
import { ORIENTATION_PROMPT } from '../data/agentPrompts'
import {
  ContentAreaSpinner,
  ErrorState,
  EmptyState,
  SearchFilterBar,
  SelectedTagsDisplay,
  PaginationControls,
  ContentTypeFilterChips,
  QuickAddMenu,
} from '../components/ui'
import {
  SearchIcon,
  ArchiveIcon,
  TrashIcon,
  ListIcon,
  BookmarkIcon,
  NoteIcon,
  PromptIcon,
  AdjustmentsIcon,
} from '../components/icons'
import type { ContentListItem, ContentSearchParams, BookmarkListItem, NoteListItem, PromptListItem, ContentType } from '../types'
import { ALL_CONTENT_TYPES } from '../types'
import { getFirstGroupTags } from '../utils'
import {
  composeDescription,
  describeSavedFilter,
  describeSearchOverlay,
  describeTagChips,
  resolveFilterContentTypes,
} from '../utils/describeFilter'

/**
 * AllContent page - unified view for all content types.
 *
 * Features:
 * - List bookmarks and notes together with unified pagination
 * - Search by text (title, description, content)
 * - Filter by tags (AND/OR modes)
 * - Sort by date or title
 * - Bookmark add/edit via page navigation
 * - Note navigation with proper return state
 */
const PAGE_SHORTCUT_IDS = [
  'app.escape',
  'app.focusPageSearch',
] as const satisfies readonly ShortcutId[]

export function AllContent(): ReactNode {
  const navigate = useNavigate()
  const location = useLocation()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const { createReturnState } = useReturnNavigation()

  // URL params for search and pagination (bookmarkable state)
  const { searchQuery: urlSearchQuery, offset, updateParams } = useContentUrlParams()

  // Local state for the search input - decoupled from URL for lag-free typing.
  // URL params update only after debounce, preventing React Router re-renders
  // from resetting the input value between keystrokes.
  const [searchQuery, setSearchQuery] = useState(urlSearchQuery)

  // Sync URL → local on view switches (pathname changes like All→Archived→Trash).
  // Same-pathname URL changes are safe to ignore because updateParams uses
  // replace:true (no history entries), so they're always our own debounce writes.
  // This prevents overwriting characters typed during the debounce window.
  const [prevPathname, setPrevPathname] = useState(location.pathname)
  if (location.pathname !== prevPathname) {
    setPrevPathname(location.pathname)
    setSearchQuery(urlSearchQuery)
  }

  // Non-cacheable utilities
  const { trackBookmarkUsage } = useBookmarks()

  // Mutation hooks
  const deleteBookmarkMutation = useDeleteBookmark()
  const restoreBookmarkMutation = useRestoreBookmark()
  const archiveBookmarkMutation = useArchiveBookmark()
  const unarchiveBookmarkMutation = useUnarchiveBookmark()
  const updateBookmarkMutation = useUpdateBookmark()
  const deleteNoteMutation = useDeleteNote()
  const restoreNoteMutation = useRestoreNote()
  const archiveNoteMutation = useArchiveNote()
  const unarchiveNoteMutation = useUnarchiveNote()
  const updateNoteMutation = useUpdateNote()
  const deletePromptMutation = useDeletePrompt()
  const restorePromptMutation = useRestorePrompt()
  const archivePromptMutation = useArchivePrompt()
  const unarchivePromptMutation = useUnarchivePrompt()
  const updatePromptMutation = useUpdatePrompt()

  const { tags: tagSuggestions } = useTagsStore()
  const { pageSize, setPageSize } = useUIPreferencesStore()

  // Tag filters from global store
  const {
    getSelectedTags,
    getTagMatch,
    addTag,
    removeTag,
    setTagMatch,
    clearFilters: clearTagFilters,
  } = useTagFilterStore()

  // Route-based view and filter ID
  const { currentView, currentFilterId } = useContentView('/app/content')

  // View key for tag filters (same logic as content type filter key)
  const tagFilterViewKey = currentFilterId !== undefined ? `filter:${currentFilterId}` : currentView
  const selectedTags = getSelectedTags(tagFilterViewKey)
  const tagMatch = getTagMatch(tagFilterViewKey)

  // Get current filter data for custom filters
  const { filters, hasFetched: filtersHasFetched } = useFiltersStore()
  const currentFilter = useMemo(
    () => currentFilterId !== undefined ? filters.find(f => f.id === currentFilterId) : undefined,
    [currentFilterId, filters]
  )

  // Page title based on view/filter
  const pageTitle = currentFilter?.name
    ?? (currentView === 'archived' ? 'Archived' : currentView === 'deleted' ? 'Trash' : 'All Content')
  usePageTitle(pageTitle)

  // Content type filter - builtin views always, filters only when multiple types exist
  const { getSelectedTypes, toggleType, clearTypes } = useContentTypeFilterStore()
  const availableContentTypes = useMemo(() => {
    if (currentFilterId === undefined) return ALL_CONTENT_TYPES
    return currentFilter ? resolveFilterContentTypes(currentFilter) : ALL_CONTENT_TYPES
  }, [currentFilterId, currentFilter])
  // A filter's stored choices are read, written, and reset only when the filter is in this account's
  // list, and their controls are disabled otherwise: a filter ID from another account's URL must
  // neither show nor change them.
  const hasFilterChoices = currentFilterId === undefined || currentFilter !== undefined
  const contentTypeFilterKey = !hasFilterChoices ? null
    : currentFilterId !== undefined ? `filter:${currentFilterId}` : currentView
  const shouldShowContentTypeFilters = currentFilterId === undefined || (filtersHasFetched && availableContentTypes.length > 1)
  const selectedContentTypes = !shouldShowContentTypeFilters
    ? undefined
    : contentTypeFilterKey !== null
      ? getSelectedTypes(contentTypeFilterKey, availableContentTypes)
      : availableContentTypes


  // Per-view sort
  const viewKey = useMemo(
    () => hasFilterChoices ? getViewKey(currentView, currentFilterId) : null,
    [hasFilterChoices, currentView, currentFilterId],
  )
  const filterDefault = useMemo(
    () => currentFilter
      ? {
          sortBy: currentFilter.default_sort_by,
          ascending: currentFilter.default_sort_ascending,
        }
      : undefined,
    [currentFilter]
  )
  const { sortBy, sortOrder, setSort, isOverridden: isSortOverridden, clearOverride: clearSortOverride, availableSortOptions } = useEffectiveSort(
    viewKey,
    currentView,
    filterDefault
  )

  // Get initial tags from current filter's first filter group (for pre-populating new bookmarks)
  const initialTagsFromFilter = useMemo(() => {
    if (!currentFilterId) return undefined
    const filter = filters.find((f) => f.id === currentFilterId)
    return getFirstGroupTags(filter)
  }, [currentFilterId, filters])

  // Page-scoped keyboard shortcuts. Escape overlaps with Layout's app.escape
  // (multi-mount duplicate-id contract): both fire — Layout closes the
  // shortcuts dialog if open; this handler blurs the search input if focused.
  useGlobalShortcuts(PAGE_SHORTCUT_IDS, {
    'app.escape': () => {
      if (document.activeElement === searchInputRef.current) {
        searchInputRef.current?.blur()
      }
    },
    'app.focusPageSearch': () => {
      searchInputRef.current?.focus()
    },
  })

  usePasteUrlHandler((url) => {
    if (currentView === 'active') {
      navigate('/app/bookmarks/new', {
        state: createReturnState({ initialUrl: url, initialTags: initialTagsFromFilter }),
      })
    }
  })

  // Debounce search query, then apply minimum length to avoid wasteful 1-char API searches.
  // effectiveSearchQuery is used for API params, URL sync, and filter state derivation.
  // Raw searchQuery still drives the input field so the user sees what they're typing.
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 300)
  const effectiveSearchQuery = debouncedSearchQuery.length >= 2 ? debouncedSearchQuery : ''

  // Derive transient-filter state from effective search query, tag store, and
  // content type filter. "Transient" = applied via the page UI on top of any
  // saved filter route. The saved filter itself is *not* counted.
  const hasContentTypeFilter = selectedContentTypes !== undefined
    && selectedContentTypes.length < availableContentTypes.length
  const hasTransientSearch = effectiveSearchQuery.length > 0
  const hasTransientTagChips = selectedTags.length > 0
  const hasTransientFilters = hasTransientSearch || hasTransientTagChips || hasContentTypeFilter

  // Effective content types: chip-narrowed when a content-type chip is active,
  // otherwise the full available set. `selectedContentTypes` is undefined only
  // when the chip row isn't shown (single-type filter route), so the nullish
  // fallback covers every case without an extra explicit guard.
  const effectiveContentTypes = selectedContentTypes ?? availableContentTypes

  // Sync debounced search to URL for bookmarkability + reset pagination.
  // Only fires when the change originated from user typing — not on initial mount,
  // back-navigation, or other URL changes that sync to local state.
  const userTypedRef = useRef(false)
  useEffect(() => {
    if (!userTypedRef.current) return
    userTypedRef.current = false
    updateParams({ q: effectiveSearchQuery, offset: 0 })
  }, [effectiveSearchQuery, updateParams])

  // Build search params
  const currentParams: ContentSearchParams = useMemo(
    () => ({
      q: effectiveSearchQuery || undefined,
      tags: selectedTags.length > 0 ? selectedTags : undefined,
      tag_match: selectedTags.length > 0 ? tagMatch : undefined,
      sort_by: sortBy,
      sort_order: sortOrder,
      offset,
      limit: pageSize,
      view: currentView,
      filter_id: currentFilterId,
      content_types: selectedContentTypes,
    }),
    [effectiveSearchQuery, selectedTags, tagMatch, sortBy, sortOrder, offset, pageSize, currentView, currentFilterId, selectedContentTypes]
  )

  // Gate content query on filter readiness to avoid a wasted API call.
  // For filter views, wait until filtersStore has loaded so we query with correct params.
  // For builtin views (All/Archived/Trash), currentFilterId is undefined so query fires immediately.
  const isFilterReady = currentFilterId === undefined || filtersHasFetched

  // When the route points at a filter that no longer exists client-side, skip the
  // content query — the backend will 404 on it, and ErrorState would hide the
  // intentionally clearer "Filter not found" empty state.
  const filterIsMissing = currentFilterId !== undefined && filtersHasFetched && currentFilter === undefined

  // Fetch content with TanStack Query
  const {
    data: queryData,
    isLoading,
    isFetching,
    error: queryError,
    refetch,
  } = useContentQuery(currentParams, { enabled: isFilterReady && !filterIsMissing })

  // View switches (All → Archived, sidebar filter changes) and search refinements
  // are intentionally handled differently during fetches:
  //
  // - Search/sort/tag/pagination: keepPreviousData shows stale results with a subtle
  //   spinner. This feels smooth because the old results are contextually similar.
  // - View/filter switches: stale data is from an entirely different view, so showing
  //   it is confusing. We show a full-page spinner instead.
  //
  // settledView tracks the last view identity for which data fully loaded. It updates
  // during render (React's "adjusting state when props change" pattern) only when
  // isFetching is false — i.e., data has arrived for the current view. During a switch,
  // viewChanged stays true until new data loads. For search within the same view,
  // currentView and currentFilterId don't change so viewChanged remains false and
  // keepPreviousData behavior is preserved.
  const [settledView, setSettledView] = useState({ view: currentView, filterId: currentFilterId })
  const viewChanged = settledView.view !== currentView || settledView.filterId !== currentFilterId
  if (!isFetching && viewChanged) {
    setSettledView({ view: currentView, filterId: currentFilterId })
  }
  const isViewSwitching = viewChanged && isFetching

  // Extract data from query result
  const items = queryData?.items ?? []
  const total = queryData?.total ?? 0
  const error = queryError ? (queryError instanceof Error ? queryError.message : 'Failed to fetch content') : null

  // Handlers
  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      userTypedRef.current = true
      setSearchQuery(e.target.value)
    },
    []
  )

  const handleTagClick = useCallback(
    (tag: string) => {
      if (!selectedTags.includes(tag)) {
        addTag(tagFilterViewKey, tag)
        updateParams({ offset: 0 })
      }
    },
    [selectedTags, addTag, tagFilterViewKey, updateParams]
  )

  const handleRemoveTag = useCallback(
    (tagToRemove: string) => {
      removeTag(tagFilterViewKey, tagToRemove)
      updateParams({ offset: 0 })
    },
    [removeTag, tagFilterViewKey, updateParams]
  )

  const handleTagMatchChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      setTagMatch(tagFilterViewKey, e.target.value as 'all' | 'any')
    },
    [setTagMatch, tagFilterViewKey]
  )

  const handleClearTagFilters = useCallback(() => {
    clearTagFilters(tagFilterViewKey)
    updateParams({ offset: 0 })
  }, [clearTagFilters, tagFilterViewKey, updateParams])

  const handleSortChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value
      const [newSortBy, newSortOrder] = value.split('-') as [SortByOption, 'asc' | 'desc']
      setSort(newSortBy, newSortOrder)
    },
    [setSort]
  )

  const handlePageChange = useCallback(
    (newOffset: number) => {
      updateParams({ offset: newOffset })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    },
    [updateParams]
  )

  const handlePageSizeChange = useCallback(
    (newSize: PageSize) => {
      setPageSize(newSize)
      updateParams({ offset: 0 })
    },
    [setPageSize, updateParams]
  )

  // Bookmark action handlers
  const handleEditClick = (bookmark: BookmarkListItem): void => {
    navigate(`/app/bookmarks/${bookmark.id}`, { state: createReturnState({ selectedContentIndex: selectedIndexRef.current }) })
  }

  const handleDeleteBookmark = async (bookmark: BookmarkListItem): Promise<void> => {
    if (currentView === 'deleted') {
      try {
        await deleteBookmarkMutation.mutateAsync({ id: bookmark.id, permanent: true })
      } catch {
        toast.error('Failed to delete bookmark')
      }
      return
    }

    try {
      await deleteBookmarkMutation.mutateAsync({ id: bookmark.id })
    } catch {
      toast.error('Failed to delete bookmark')
    }
  }

  const handleArchiveBookmark = async (bookmark: BookmarkListItem): Promise<void> => {
    try {
      await archiveBookmarkMutation.mutateAsync(bookmark.id)
    } catch {
      toast.error('Failed to archive bookmark')
    }
  }

  const handleUnarchiveBookmark = async (bookmark: BookmarkListItem): Promise<void> => {
    try {
      await unarchiveBookmarkMutation.mutateAsync(bookmark.id)
    } catch {
      toast.error('Failed to unarchive bookmark')
    }
  }

  const handleRestoreBookmark = async (bookmark: BookmarkListItem): Promise<void> => {
    try {
      await restoreBookmarkMutation.mutateAsync(bookmark.id)
    } catch {
      toast.error('Failed to restore bookmark')
    }
  }

  const handleTagRemoveBookmark = async (bookmark: BookmarkListItem, tag: string): Promise<void> => {
    try {
      const newTags = bookmark.tags.filter((t) => t !== tag)
      await updateBookmarkMutation.mutateAsync({ id: bookmark.id, data: { tags: newTags } })
    } catch {
      toast.error('Failed to remove tag')
    }
  }

  const handleTagAddBookmark = async (bookmark: BookmarkListItem, tag: string): Promise<void> => {
    try {
      const newTags = [...bookmark.tags, tag]
      await updateBookmarkMutation.mutateAsync({ id: bookmark.id, data: { tags: newTags } })
    } catch {
      toast.error('Failed to add tag')
    }
  }

  const handleCancelScheduledArchiveBookmark = async (bookmark: BookmarkListItem): Promise<void> => {
    try {
      await updateBookmarkMutation.mutateAsync({ id: bookmark.id, data: { archived_at: null } })
    } catch {
      toast.error('Failed to cancel scheduled archive')
    }
  }

  // Note action handlers
  const handleViewNote = (note: NoteListItem): void => {
    navigate(`/app/notes/${note.id}`, { state: createReturnState({ selectedContentIndex: selectedIndexRef.current }) })
  }

  const handleDeleteNote = async (note: NoteListItem): Promise<void> => {
    if (currentView === 'deleted') {
      try {
        await deleteNoteMutation.mutateAsync({ id: note.id, permanent: true })
      } catch {
        toast.error('Failed to delete note')
      }
      return
    }

    try {
      await deleteNoteMutation.mutateAsync({ id: note.id })
    } catch {
      toast.error('Failed to delete note')
    }
  }

  const handleArchiveNote = async (note: NoteListItem): Promise<void> => {
    try {
      await archiveNoteMutation.mutateAsync(note.id)
    } catch {
      toast.error('Failed to archive note')
    }
  }

  const handleUnarchiveNote = async (note: NoteListItem): Promise<void> => {
    try {
      await unarchiveNoteMutation.mutateAsync(note.id)
    } catch {
      toast.error('Failed to unarchive note')
    }
  }

  const handleRestoreNote = async (note: NoteListItem): Promise<void> => {
    try {
      await restoreNoteMutation.mutateAsync(note.id)
    } catch {
      toast.error('Failed to restore note')
    }
  }

  const handleTagRemoveNote = async (note: NoteListItem, tag: string): Promise<void> => {
    try {
      const newTags = note.tags.filter((t) => t !== tag)
      await updateNoteMutation.mutateAsync({ id: note.id, data: { tags: newTags } })
    } catch {
      toast.error('Failed to remove tag')
    }
  }

  const handleTagAddNote = async (note: NoteListItem, tag: string): Promise<void> => {
    try {
      const newTags = [...note.tags, tag]
      await updateNoteMutation.mutateAsync({ id: note.id, data: { tags: newTags } })
    } catch {
      toast.error('Failed to add tag')
    }
  }

  const handleCancelScheduledArchiveNote = async (note: NoteListItem): Promise<void> => {
    try {
      await updateNoteMutation.mutateAsync({ id: note.id, data: { archived_at: null } })
    } catch {
      toast.error('Failed to cancel scheduled archive')
    }
  }

  // Prompt action handlers
  const handleViewPrompt = (prompt: PromptListItem): void => {
    navigate(`/app/prompts/${prompt.id}`, { state: createReturnState({ selectedContentIndex: selectedIndexRef.current }) })
  }

  const handleDeletePrompt = async (prompt: PromptListItem): Promise<void> => {
    if (currentView === 'deleted') {
      try {
        await deletePromptMutation.mutateAsync({ id: prompt.id, permanent: true })
      } catch {
        toast.error('Failed to delete prompt')
      }
      return
    }

    try {
      await deletePromptMutation.mutateAsync({ id: prompt.id })
    } catch {
      toast.error('Failed to delete prompt')
    }
  }

  const handleArchivePrompt = async (prompt: PromptListItem): Promise<void> => {
    try {
      await archivePromptMutation.mutateAsync(prompt.id)
    } catch {
      toast.error('Failed to archive prompt')
    }
  }

  const handleUnarchivePrompt = async (prompt: PromptListItem): Promise<void> => {
    try {
      await unarchivePromptMutation.mutateAsync(prompt.id)
    } catch {
      toast.error('Failed to unarchive prompt')
    }
  }

  const handleRestorePrompt = async (prompt: PromptListItem): Promise<void> => {
    try {
      await restorePromptMutation.mutateAsync(prompt.id)
    } catch {
      toast.error('Failed to restore prompt')
    }
  }

  const handleTagRemovePrompt = async (prompt: PromptListItem, tag: string): Promise<void> => {
    try {
      const newTags = prompt.tags.filter((t) => t !== tag)
      await updatePromptMutation.mutateAsync({ id: prompt.id, data: { tags: newTags } })
    } catch {
      toast.error('Failed to remove tag')
    }
  }

  const handleTagAddPrompt = async (prompt: PromptListItem, tag: string): Promise<void> => {
    try {
      const newTags = [...prompt.tags, tag]
      await updatePromptMutation.mutateAsync({ id: prompt.id, data: { tags: newTags } })
    } catch {
      toast.error('Failed to add tag')
    }
  }

  const handleCancelScheduledArchivePrompt = async (prompt: PromptListItem): Promise<void> => {
    try {
      await updatePromptMutation.mutateAsync({ id: prompt.id, data: { archived_at: null } })
    } catch {
      toast.error('Failed to cancel scheduled archive')
    }
  }

  // Convert ContentListItem to type-specific item for card components
  const toBookmarkListItem = (item: ContentListItem): BookmarkListItem => ({
    id: item.id,
    url: item.url || '',
    title: item.title,
    description: item.description,
    summary: null,
    tags: item.tags,
    created_at: item.created_at,
    updated_at: item.updated_at,
    last_used_at: item.last_used_at,
    deleted_at: item.deleted_at,
    archived_at: item.archived_at,
    content_preview: item.content_preview,
    is_public: item.is_public,
  })

  const toNoteListItem = (item: ContentListItem): NoteListItem => ({
    id: item.id,
    title: item.title || '',
    description: item.description,
    tags: item.tags,
    created_at: item.created_at,
    updated_at: item.updated_at,
    last_used_at: item.last_used_at,
    deleted_at: item.deleted_at,
    archived_at: item.archived_at,
    content_preview: item.content_preview,
    is_public: item.is_public,
  })

  const toPromptListItem = (item: ContentListItem): PromptListItem => ({
    id: item.id,
    name: item.name || '',
    title: item.title,
    description: item.description,
    tags: item.tags,
    arguments: item.arguments || [],
    created_at: item.created_at,
    updated_at: item.updated_at,
    last_used_at: item.last_used_at,
    deleted_at: item.deleted_at,
    archived_at: item.archived_at,
    content_preview: item.content_preview,
    is_public: item.is_public,
  })

  // Pagination calculations
  const totalPages = Math.ceil(total / pageSize)
  const currentPage = Math.floor(offset / pageSize) + 1
  const hasMore = offset + items.length < total

  // Quick-add handlers
  const handleQuickAddBookmark = useCallback((): void => {
    navigate('/app/bookmarks/new', { state: createReturnState({ initialTags: initialTagsFromFilter }) })
  }, [navigate, createReturnState, initialTagsFromFilter])

  const handleQuickAddNote = useCallback((): void => {
    navigate('/app/notes/new', { state: createReturnState({ initialTags: initialTagsFromFilter }) })
  }, [navigate, createReturnState, initialTagsFromFilter])

  const handleQuickAddPrompt = useCallback((): void => {
    navigate('/app/prompts/new', { state: createReturnState({ initialTags: initialTagsFromFilter }) })
  }, [navigate, createReturnState, initialTagsFromFilter])

  const contentTypeActions = useMemo<Record<ContentType, {
    pluralLabel: string
    buttonLabel: string
    onClick: () => void
  }>>(() => ({
    bookmark: {
      pluralLabel: 'bookmarks',
      buttonLabel: 'New Bookmark',
      onClick: handleQuickAddBookmark,
    },
    note: {
      pluralLabel: 'notes',
      buttonLabel: 'New Note',
      onClick: handleQuickAddNote,
    },
    prompt: {
      pluralLabel: 'prompts',
      buttonLabel: 'New Prompt',
      onClick: handleQuickAddPrompt,
    },
  }), [handleQuickAddBookmark, handleQuickAddNote, handleQuickAddPrompt])

  // Keyboard navigation for content list
  // Restore selection from return navigation (e.g. after viewing a note and pressing back)
  const restoredIndex = useOwnedLocationState<{ selectedContentIndex?: number }>()?.selectedContentIndex
  const initialContentIndex = restoredIndex ?? -1
  // Ref tracks current selection so navigation handlers (defined earlier) can include it in state
  const selectedIndexRef = useRef(initialContentIndex)

  // Auto-focus search input on mount and when navigating between views/filters
  // so keyboard navigation works immediately
  useEffect(() => {
    searchInputRef.current?.focus()
  }, [location.pathname])

  const handleItemSelect = (index: number): void => {
    const item = items[index]
    if (!item) return
    if (item.type === 'bookmark') {
      if (item.url) {
        window.open(item.url, '_blank', 'noopener,noreferrer')
      }
    } else if (item.type === 'note') {
      handleViewNote(toNoteListItem(item))
    } else if (item.type === 'prompt') {
      handleViewPrompt(toPromptListItem(item))
    }
  }

  const handleExitTop = useCallback(() => {
    searchInputRef.current?.focus()
  }, [])

  const {
    selectedIndex,
    mouseMoved: contentMouseMoved,
    resetSelection,
    getInputProps: getContentInputProps,
    getListProps: getContentListProps,
    getItemProps: getContentItemProps,
  } = useListKeyboardNavigation({
    itemCount: items.length,
    onSelect: handleItemSelect,
    onExitTop: handleExitTop,
    initialIndex: initialContentIndex,
    resetIndex: -1,
    idPrefix: 'content-item',
  })

  useEffect(() => {
    selectedIndexRef.current = selectedIndex
  }, [selectedIndex])

  // Reset selection when filters change, but not on initial mount (to preserve restored selection).
  // Comparing against the previous value (instead of a boolean flag) survives StrictMode's
  // double-effect execution where a simple "skip first" ref would be set to false on the
  // first invocation and then fail to skip the second.
  const resetKey = `${currentView}:${currentFilterId}:${effectiveSearchQuery}:${selectedTags.join(',')}:${tagMatch}:${sortBy}:${sortOrder}:${offset}:${pageSize}:${selectedContentTypes?.join(',')}`
  const prevResetKeyRef = useRef(resetKey)
  useEffect(() => {
    if (prevResetKeyRef.current === resetKey) return
    prevResetKeyRef.current = resetKey
    resetSelection()
  }, [resetKey, resetSelection])

  const contentInputProps = getContentInputProps()

  // Render content based on state
  const renderContent = (): ReactNode => {
    if (error) {
      return <ErrorState message={error} onRetry={() => refetch()} />
    }

    if (items.length === 0) {
      if (currentView === 'archived') {
        if (hasTransientFilters) {
          return (
            <EmptyState
              icon={<SearchIcon />}
              title="No archived content found"
              description="Try adjusting your search or filter."
            />
          )
        }
        return (
          <EmptyState
            icon={<ArchiveIcon />}
            title="No archived content"
            description="Content you archive will appear here."
          />
        )
      }

      if (currentView === 'deleted') {
        if (hasTransientFilters) {
          return (
            <EmptyState
              icon={<SearchIcon />}
              title="No deleted content found"
              description="Try adjusting your search or filter."
            />
          )
        }
        return (
          <EmptyState
            icon={<TrashIcon />}
            title="Trash is empty"
            description="Items in trash are permanently deleted after 30 days."
          />
        )
      }

      if (filterIsMissing) {
        return (
          <EmptyState
            icon={<AdjustmentsIcon />}
            title="Filter not found"
            description="This filter may have been deleted."
            actions={[{
              label: 'Back to All Content',
              onClick: () => navigate('/app/content'),
              variant: 'secondary',
            }]}
          />
        )
      }

      // Saved-filter route owns ALL empty cases on the route, including those
      // where transient filters layer on top. Without this hoist, the
      // transient branch below would silently suppress the saved-filter
      // context the user needs.
      if (currentFilterId !== undefined && currentFilter !== undefined) {
        const savedFilterCopy = describeSavedFilter(currentFilter, effectiveContentTypes, currentView)

        // Compose overlay clauses for any layered transients. Tag chips get a
        // describeTagChips overlay; a transient search gets a short
        // "Matching '…'" appendix. Content-type narrowing is already
        // reflected in the noun via effectiveContentTypes.
        const overlayFragments: string[] = []
        if (hasTransientTagChips) {
          overlayFragments.push(
            describeTagChips(
              selectedTags,
              tagMatch,
              effectiveContentTypes,
              availableContentTypes,
              currentView,
              'overlay',
            ).description,
          )
        }
        if (hasTransientSearch) {
          overlayFragments.push(describeSearchOverlay(effectiveSearchQuery))
        }
        const description = composeDescription(...overlayFragments)

        // Visibility-breaking transients suppress CTAs: a new item with the
        // filter's tags won't necessarily satisfy a layered search or
        // transient tag chip, so promising "create one" would mislead.
        // Content-type narrowing is safe — it just trims the CTA list to the
        // types the user is currently viewing.
        const transientBreaksVisibility = hasTransientSearch || hasTransientTagChips
        const ctaContentTypes = transientBreaksVisibility ? [] : effectiveContentTypes
        const orderedCTATypes = [...ctaContentTypes].sort((left, right) => (
          ALL_CONTENT_TYPES.indexOf(left) - ALL_CONTENT_TYPES.indexOf(right)
        ))
        // Pre-fill tags from the filter's first AND group so creating from
        // this empty state produces an item that's visible here. Filter
        // expressions are DNF (AND-of-tags ORed across groups, no exclusion),
        // so satisfying group 1 always satisfies the whole filter via the OR
        // — same behavior as the QuickAddMenu on filter routes.
        const filterEmptyActions = orderedCTATypes.map((type) => ({
          label: contentTypeActions[type].buttonLabel,
          onClick: contentTypeActions[type].onClick,
          variant: 'secondary' as const,
        }))
        return (
          <EmptyState
            icon={<AdjustmentsIcon />}
            title={savedFilterCopy.title}
            description={description}
            actions={filterEmptyActions}
          />
        )
      }

      if (hasTransientFilters) {
        // Tag chips get descriptive copy (the user can't always see the
        // combined selection at a glance, especially on narrow viewports).
        // Search-query-only and content-type-chip-only empty states keep
        // generic copy — those dimensions are already visible in the input /
        // chip row, so regenerating them as prose adds nothing.
        if (hasTransientTagChips) {
          const tagChipsCopy = describeTagChips(
            selectedTags,
            tagMatch,
            effectiveContentTypes,
            availableContentTypes,
            currentView,
            'standalone',
          )
          return (
            <EmptyState
              icon={<SearchIcon />}
              title={tagChipsCopy.title ?? 'No content found'}
              description={tagChipsCopy.description}
            />
          )
        }
        return (
          <EmptyState
            icon={<SearchIcon />}
            title="No content found"
            description="Try adjusting your search or filter."
          />
        )
      }

      const typeOrder = ALL_CONTENT_TYPES
      const orderedContentTypes = [...availableContentTypes].sort((left, right) => (
        typeOrder.indexOf(left) - typeOrder.indexOf(right)
      ))
      const isSingleType = orderedContentTypes.length === 1
      const primaryType = isSingleType ? orderedContentTypes[0] : null
      const emptyStateTitle = isSingleType && primaryType
        ? `No ${contentTypeActions[primaryType].pluralLabel} yet`
        : 'No content yet'
      const emptyStateDescription = isSingleType && primaryType
        ? `Create ${contentTypeActions[primaryType].pluralLabel} to see them here.`
        : 'Create content to see it here.'
      const emptyStateActions = orderedContentTypes.map((type) => ({
        label: contentTypeActions[type].buttonLabel,
        onClick: contentTypeActions[type].onClick,
        variant: 'secondary' as const,
      }))
      const emptyStateIcon = isSingleType
        ? (primaryType === 'bookmark'
          ? <BookmarkIcon />
          : primaryType === 'note'
            ? <NoteIcon />
            : primaryType === 'prompt'
              ? <PromptIcon />
              : <ListIcon />)
        : <ListIcon />

      return (
        <EmptyState
          icon={emptyStateIcon}
          title={emptyStateTitle}
          description={emptyStateDescription}
          actions={emptyStateActions}
          footer={
            <div className="mx-auto mt-8 w-full max-w-md border-t border-gray-100 pt-6">
              <p className="mb-3 text-sm text-gray-500">New to Tiddly? Have your AI agent show you around.</p>
              <AgentPromptCard
                explanation="Paste this prompt into your AI agent."
                prompt={ORIENTATION_PROMPT}
                className="shadow-sm"
              />
            </div>
          }
        />
      )
    }

    return (
      <>
        {/* Content list - reduce side padding on mobile for more card space */}
        <div className="-mx-2 md:mx-0" {...getContentListProps()} data-mouse-moved={contentMouseMoved || undefined}>
          {items.map((item, index) => {
            const itemProps = getContentItemProps(index)
            if (item.type === 'bookmark') {
              return (
                <div key={`bookmark-${item.id}`} {...itemProps} >
                  <BookmarkCard
                    bookmark={toBookmarkListItem(item)}
                    view={currentView}
                    sortBy={sortBy}
                    onEdit={currentView !== 'deleted' ? handleEditClick : undefined}
                    onDelete={handleDeleteBookmark}
                    onArchive={currentView === 'active' ? handleArchiveBookmark : undefined}
                    onUnarchive={currentView === 'archived' ? handleUnarchiveBookmark : undefined}
                    onRestore={currentView === 'deleted' ? handleRestoreBookmark : undefined}
                    onCancelScheduledArchive={currentView === 'active' ? handleCancelScheduledArchiveBookmark : undefined}
                    onTagClick={handleTagClick}
                    onTagRemove={currentView !== 'deleted' ? handleTagRemoveBookmark : undefined}
                    onTagAdd={currentView !== 'deleted' ? handleTagAddBookmark : undefined}
                    tagSuggestions={tagSuggestions}
                    onLinkClick={(b) => trackBookmarkUsage(b.id)}
                  />
                </div>
              )
            }
            if (item.type === 'prompt') {
              return (
                <div key={`prompt-${item.id}`} {...itemProps} >
                  <PromptCard
                    prompt={toPromptListItem(item)}
                    view={currentView}
                    sortBy={sortBy}
                    onView={handleViewPrompt}
                    onDelete={handleDeletePrompt}
                    onArchive={currentView === 'active' ? handleArchivePrompt : undefined}
                    onUnarchive={currentView === 'archived' ? handleUnarchivePrompt : undefined}
                    onRestore={currentView === 'deleted' ? handleRestorePrompt : undefined}
                    onCancelScheduledArchive={currentView === 'active' ? handleCancelScheduledArchivePrompt : undefined}
                    onTagClick={handleTagClick}
                    onTagRemove={currentView !== 'deleted' ? handleTagRemovePrompt : undefined}
                    onTagAdd={currentView !== 'deleted' ? handleTagAddPrompt : undefined}
                    tagSuggestions={tagSuggestions}
                  />
                </div>
              )
            }
            return (
              <div key={`note-${item.id}`} {...itemProps} >
                <NoteCard
                  note={toNoteListItem(item)}
                  view={currentView}
                  sortBy={sortBy}
                  onView={handleViewNote}
                  onDelete={handleDeleteNote}
                  onArchive={currentView === 'active' ? handleArchiveNote : undefined}
                  onUnarchive={currentView === 'archived' ? handleUnarchiveNote : undefined}
                  onRestore={currentView === 'deleted' ? handleRestoreNote : undefined}
                  onCancelScheduledArchive={currentView === 'active' ? handleCancelScheduledArchiveNote : undefined}
                  onTagClick={handleTagClick}
                  onTagRemove={currentView !== 'deleted' ? handleTagRemoveNote : undefined}
                  onTagAdd={currentView !== 'deleted' ? handleTagAddNote : undefined}
                  tagSuggestions={tagSuggestions}
                />
              </div>
            )
          })}
        </div>

        {/* Pagination */}
        <PaginationControls
          currentPage={currentPage}
          totalPages={totalPages}
          pageSize={pageSize}
          hasMore={hasMore}
          offset={offset}
          total={total}
          onPageChange={handlePageChange}
          onPageSizeChange={handlePageSizeChange}
        />
      </>
    )
  }

  // Content type toggle handler
  const handleContentTypeToggle = useCallback(
    (type: ContentType) => {
      if (contentTypeFilterKey === null) return
      toggleType(contentTypeFilterKey, type, availableContentTypes)
      updateParams({ offset: 0 })
    },
    [toggleType, contentTypeFilterKey, availableContentTypes, updateParams]
  )

  // Reset filters
  const hasNonDefaultFilters = useMemo(() => {
    const hasContentTypeOverride = selectedContentTypes !== undefined
      && selectedContentTypes.length < availableContentTypes.length
    const hasTagFilters = selectedTags.length > 0
    return hasContentTypeOverride || hasTagFilters || isSortOverridden || effectiveSearchQuery.length > 0
  }, [selectedContentTypes, availableContentTypes, selectedTags, isSortOverridden, effectiveSearchQuery])

  const handleResetFilters = useCallback(() => {
    if (contentTypeFilterKey !== null) clearTypes(contentTypeFilterKey)
    clearTagFilters(tagFilterViewKey)
    clearSortOverride()
    setSearchQuery('')
    updateParams({ q: '', offset: 0 })
  }, [clearTypes, contentTypeFilterKey, clearTagFilters, tagFilterViewKey, clearSortOverride, updateParams])

  // Show quick-add menu for active view (All, or any custom list)
  const showQuickAdd = currentView === 'active'

  return (
    <div className="pt-3">
      {/* Search and filters - always mounted to preserve focus */}
      <div className="mb-3 md:mb-5 space-y-3">
        <SearchFilterBar
          searchInputRef={searchInputRef}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          onSearchKeyDown={contentInputProps.onKeyDown}
          searchAriaActiveDescendant={contentInputProps['aria-activedescendant']}
          searchPlaceholder={`Search ${pageTitle}...`}
          tagSuggestions={tagSuggestions}
          selectedTags={selectedTags}
          onTagSelect={handleTagClick}
          sortValue={`${sortBy}-${sortOrder}`}
          onSortChange={handleSortChange}
          availableSortOptions={availableSortOptions}
          sortDisabled={!hasFilterChoices}
          leftSlot={
            showQuickAdd ? (
              <QuickAddMenu
                onAddBookmark={handleQuickAddBookmark}
                onAddNote={handleQuickAddNote}
                onAddPrompt={handleQuickAddPrompt}
                contentTypes={currentFilter?.content_types}
              />
            ) : undefined
          }
          hasNonDefaultFilters={hasNonDefaultFilters}
          onReset={handleResetFilters}
          isFetching={isFetching && !isLoading && !isViewSwitching}
        />
        {/* Content type filter chips */}
        {selectedContentTypes && (
          <ContentTypeFilterChips
            selectedTypes={selectedContentTypes}
            availableTypes={availableContentTypes}
            onChange={handleContentTypeToggle}
            disabled={!hasFilterChoices}
          />
        )}
        <SelectedTagsDisplay
          selectedTags={selectedTags}
          tagMatch={tagMatch}
          onRemoveTag={handleRemoveTag}
          onTagMatchChange={handleTagMatchChange}
          onClearFilters={handleClearTagFilters}
        />
      </div>

      {/* Content - spinner for initial load, results for all other states */}
      {isLoading || isViewSwitching || !isFilterReady ? (
        <ContentAreaSpinner label="Loading content..." />
      ) : (
        <div aria-busy={isFetching && !isLoading ? true : undefined}>
          {renderContent()}
        </div>
      )}

    </div>
  )
}
