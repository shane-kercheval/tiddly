/**
 * Main sidebar component with navigation, inline management UI, and drag-and-drop.
 */
import { useState, useMemo, useCallback, useEffect } from 'react'
import type { ReactNode } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { withPageOwner } from '../../hooks/useOwnedLocationState'
import toast from 'react-hot-toast'
import { prefetchRoute } from '../../routePrefetch'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragOverlay,
  type DragStartEvent,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { useSidebarStore } from '../../stores/sidebarStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useFiltersStore } from '../../stores/filtersStore'
import { useTagsStore } from '../../stores/tagsStore'
import { useTabNavigation } from '../../hooks/useTabNavigation'
import { useCollectionOperations } from '../../hooks/useCollectionOperations'
import { useFilterOperations } from '../../hooks/useFilterOperations'
import { getFirstGroupTags } from '../../utils'
import { formatShortcut } from '../../utils/platform'
import { getShortcut } from '../../shortcuts/registry'
import { SidebarNavItem } from './SidebarNavItem'
import { SidebarUserSection } from './SidebarUserSection'
import { SortableNavItem } from './SortableSidebarItem'
import { SortableCollectionItem } from './SortableSidebarCollection'
import {
  getItemId,
  getCollectionChildId,
  parseCollectionChildId,
  computedToMinimal,
  customCollisionDetection,
} from './sidebarDndUtils'
import { getFilterRoute } from './routes'
import { FilterModal } from '../FilterModal'
import { CollectionModal } from '../CollectionModal'
import {
  UserIcon,
  MenuIcon,
  CollapseIcon,
  PlusIcon,
  BookmarkIcon,
  NoteIcon,
  PromptIcon,
  TagIcon,
  KeyIcon,
  AdjustmentsIcon,
  SparklesIcon,
  HistoryIcon,
  GlobeIcon,
  HelpIcon,
  ExternalLinkIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChromeMonoIcon,
  IconWithBadge,
} from '../icons'
import { Tooltip } from '../ui'
import { DESKTOP_SIDEBAR_ID } from '../../constants/sidebar'
import type {
  SidebarItemComputed,
  SidebarBuiltinItemComputed,
  SidebarFilterItemComputed,
  SidebarCollectionComputed,
  SidebarOrder,
  ContentFilter,
} from '../../types'

const SIDEBAR_VERSION = 1

/**
 * Cancelable debounce utility.
 * Returns a debounced function with a .cancel() method for cleanup.
 */
interface DebouncedFunction<T extends (...args: Parameters<T>) => void> {
  (...args: Parameters<T>): void
  cancel: () => void
}

function debounce<T extends (...args: Parameters<T>) => void>(
  fn: T,
  delay: number
): DebouncedFunction<T> {
  let timeoutId: ReturnType<typeof setTimeout> | null = null

  const debouncedFn = (...args: Parameters<T>): void => {
    if (timeoutId) {
      clearTimeout(timeoutId)
    }
    timeoutId = setTimeout(() => {
      timeoutId = null
      fn(...args)
    }, delay)
  }

  debouncedFn.cancel = (): void => {
    if (timeoutId) {
      clearTimeout(timeoutId)
      timeoutId = null
    }
  }

  return debouncedFn
}

interface SidebarContentProps {
  isCollapsed: boolean
  onNavClick?: () => void
  onOpenPalette?: () => void
}

function SidebarContent({ isCollapsed, onNavClick, onOpenPalette }: SidebarContentProps): ReactNode {
  const navigate = useNavigate()
  const location = useLocation()
  const { toggleCollapse, isGroupCollapsed, toggleGroup, expandedSections, toggleSection } =
    useSidebarStore()
  const sidebar = useSettingsStore((state) => state.sidebar)
  const updateSidebar = useSettingsStore((state) => state.updateSidebar)
  const setSidebarOptimistic = useSettingsStore((state) => state.setSidebarOptimistic)
  const rollbackSidebar = useSettingsStore((state) => state.rollbackSidebar)
  const filters = useFiltersStore((state) => state.filters)
  const tags = useTagsStore((state) => state.tags)
  const { currentFilterId } = useTabNavigation()

  // CRUD operations hooks
  const {
    createCollection,
    updateCollection,
    renameCollection,
    deleteCollection,
  } = useCollectionOperations()
  const {
    createFilter,
    updateFilter,
    deleteFilter,
  } = useFilterOperations()

  const currentFilter = useMemo(
    () => currentFilterId !== undefined ? filters.find((filter) => filter.id === currentFilterId) : undefined,
    [currentFilterId, filters]
  )
  const initialTagsFromFilter = useMemo(() => getFirstGroupTags(currentFilter), [currentFilter])

  // Modal state
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false)
  const [editingFilter, setEditingFilter] = useState<ContentFilter | undefined>(undefined)
  const [isCollectionModalOpen, setIsCollectionModalOpen] = useState(false)
  const [editingCollection, setEditingCollection] = useState<SidebarCollectionComputed | undefined>(undefined)

  // Drag state
  const [activeId, setActiveId] = useState<string | null>(null)

  // Quick-add handlers
  const handleQuickAddBookmark = (): void => {
    navigate('/app/bookmarks/new', {
      state: withPageOwner({
        returnTo: location.pathname + location.search,
        initialTags: initialTagsFromFilter,
      }),
    })
    onNavClick?.()
  }

  const handleQuickAddNote = (): void => {
    navigate('/app/notes/new', {
      state: withPageOwner({
        returnTo: location.pathname + location.search,
        initialTags: initialTagsFromFilter,
      }),
    })
    onNavClick?.()
  }

  const handleQuickAddPrompt = (): void => {
    navigate('/app/prompts/new', {
      state: withPageOwner({
        returnTo: location.pathname + location.search,
        initialTags: initialTagsFromFilter,
      }),
    })
    onNavClick?.()
  }

  // Configure sensors for pointer and keyboard
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 }, // Prevent accidental drags
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  )

  // Get root-level sortable IDs only (groups are treated as atomic units)
  // In-group items have their own nested SortableContext in SortableSidebarGroup
  const rootItemIds = useMemo(() => {
    if (!sidebar) return []
    return sidebar.items.map(getItemId)
  }, [sidebar])

  // Debounced sidebar update with error handling and rollback
  const debouncedUpdateSidebar = useMemo(
    () =>
      debounce((newSidebar: SidebarOrder) => {
        updateSidebar(newSidebar).catch(() => {
          rollbackSidebar()
          toast.error('Failed to save sidebar order')
        })
      }, 300),
    [updateSidebar, rollbackSidebar]
  )

  // Cleanup debounce on unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      debouncedUpdateSidebar.cancel()
    }
  }, [debouncedUpdateSidebar])

  // Get full filter data from store by ID
  const getFilterById = useCallback(
    (id: string): ContentFilter | undefined => {
      return filters.find((f) => f.id === id)
    },
    [filters]
  )

  // Compute filters available for collection modal (not already in other collections)
  const getAvailableFiltersForCollection = useCallback(
    (editingCollectionId?: string): ContentFilter[] => {
      if (!sidebar) return filters

      const placedFilterIds = new Set<string>()
      for (const item of sidebar.items) {
        // Skip the collection being edited (its filters should remain available)
        if (item.type === 'collection' && item.id !== editingCollectionId) {
          for (const child of item.items) {
            if (child.type === 'filter') {
              placedFilterIds.add(child.id)
            }
          }
        }
      }

      return filters.filter((f) => !placedFilterIds.has(f.id))
    },
    [sidebar, filters]
  )

  // Open collection modal for creating
  const handleNewCollection = (): void => {
    setEditingCollection(undefined)
    setIsCollectionModalOpen(true)
  }

  // Open collection modal for editing
  const handleEditCollection = (collectionId: string): void => {
    const collection = sidebar?.items.find(
      (item): item is SidebarCollectionComputed => item.type === 'collection' && item.id === collectionId
    )
    if (collection) {
      setEditingCollection(collection)
      setIsCollectionModalOpen(true)
    }
  }

  // Open filter modal for editing
  const handleEditFilter = (filterId: string): void => {
    const filter = getFilterById(filterId)
    if (filter) {
      setEditingFilter(filter)
      setIsFilterModalOpen(true)
    }
  }

  // Delete a filter - wraps hook with navigation
  const handleDeleteFilter = async (filterId: string): Promise<void> => {
    const wasViewingDeletedFilter = currentFilterId === filterId
    const success = await deleteFilter(filterId)
    // Navigate after successful deletion (not before, to avoid confusing state on failure)
    if (success && wasViewingDeletedFilter) {
      navigate('/app/content')
    }
  }

  // Open filter modal for creating
  const handleNewFilter = (): void => {
    setEditingFilter(undefined)
    setIsFilterModalOpen(true)
  }

  // Create filter - wraps hook with navigation
  const handleCreateFilter = async (
    data: Parameters<typeof createFilter>[0]
  ): Promise<Awaited<ReturnType<typeof createFilter>>> => {
    const result = await createFilter(data)
    // Navigate to the new filter using path-based route
    navigate(getFilterRoute(result.id))
    return result
  }

  // Update filter - direct passthrough to hook
  const handleUpdateFilter = updateFilter

  // Drag handlers
  const handleDragStart = (event: DragStartEvent): void => {
    setActiveId(event.active.id as string)
  }

  const handleDragOver = (): void => {
    // Could implement hover highlighting for collections here
  }

  const handleDragEnd = (event: DragEndEvent): void => {
    setActiveId(null)

    const { active, over } = event
    if (!over || active.id === over.id || !sidebar) return

    const activeIdStr = active.id as string
    const overIdStr = over.id as string

    const items = [...sidebar.items]

    // Parse IDs to determine what's being dragged and where
    const activeCollectionChild = parseCollectionChildId(activeIdStr)
    const overCollectionChild = parseCollectionChildId(overIdStr)
    const isOverDropzone = overIdStr.startsWith('dropzone:')
    const isDraggingCollection = activeIdStr.startsWith('collection:')

    // Case 1: Dragging an item within a collection (intra-collection reorder)
    if (activeCollectionChild && overCollectionChild && activeCollectionChild.collectionId === overCollectionChild.collectionId) {
      const collectionIndex = items.findIndex(
        (item): item is SidebarCollectionComputed =>
          item.type === 'collection' && item.id === activeCollectionChild.collectionId
      )
      if (collectionIndex === -1) return

      const collection = items[collectionIndex] as SidebarCollectionComputed
      const collectionItems = [...collection.items]

      const activeChildIndex = collectionItems.findIndex(
        (child) => getCollectionChildId(collection.id, child) === activeIdStr
      )
      const overChildIndex = collectionItems.findIndex(
        (child) => getCollectionChildId(collection.id, child) === overIdStr
      )

      if (activeChildIndex === -1 || overChildIndex === -1) return

      // Reorder within collection
      const [removed] = collectionItems.splice(activeChildIndex, 1)
      collectionItems.splice(overChildIndex, 0, removed)

      items[collectionIndex] = { ...collection, items: collectionItems }

      setSidebarOptimistic(items)
      debouncedUpdateSidebar({ version: SIDEBAR_VERSION, items: computedToMinimal(items) })
      return
    }

    // Case 2: Dragging from a collection to a dropzone (another collection or same collection)
    if (activeCollectionChild && isOverDropzone && !isDraggingCollection) {
      const targetCollectionId = overIdStr.replace('dropzone:', '')

      // Find source and target collections
      const sourceCollectionIndex = items.findIndex(
        (item): item is SidebarCollectionComputed =>
          item.type === 'collection' && item.id === activeCollectionChild.collectionId
      )
      const targetCollectionIndex = items.findIndex(
        (item): item is SidebarCollectionComputed =>
          item.type === 'collection' && item.id === targetCollectionId
      )

      if (sourceCollectionIndex === -1 || targetCollectionIndex === -1) return

      const sourceCollection = items[sourceCollectionIndex] as SidebarCollectionComputed
      const sourceItems = [...sourceCollection.items]

      const activeChildIndex = sourceItems.findIndex(
        (child) => getCollectionChildId(sourceCollection.id, child) === activeIdStr
      )
      if (activeChildIndex === -1) return

      // Remove from source collection
      const [removed] = sourceItems.splice(activeChildIndex, 1)
      items[sourceCollectionIndex] = { ...sourceCollection, items: sourceItems }

      // Add to target collection
      const targetCollection = items[targetCollectionIndex] as SidebarCollectionComputed
      items[targetCollectionIndex] = {
        ...targetCollection,
        items: [...targetCollection.items, removed],
      }

      setSidebarOptimistic(items)
      debouncedUpdateSidebar({ version: SIDEBAR_VERSION, items: computedToMinimal(items) })
      return
    }

    // Case 3: Dragging from a collection to root level
    if (activeCollectionChild && !isOverDropzone && !overCollectionChild) {
      const sourceCollectionIndex = items.findIndex(
        (item): item is SidebarCollectionComputed =>
          item.type === 'collection' && item.id === activeCollectionChild.collectionId
      )
      if (sourceCollectionIndex === -1) return

      const sourceCollection = items[sourceCollectionIndex] as SidebarCollectionComputed
      const sourceItems = [...sourceCollection.items]

      const activeChildIndex = sourceItems.findIndex(
        (child) => getCollectionChildId(sourceCollection.id, child) === activeIdStr
      )
      if (activeChildIndex === -1) return

      // Remove from source collection
      const [removed] = sourceItems.splice(activeChildIndex, 1)
      items[sourceCollectionIndex] = { ...sourceCollection, items: sourceItems }

      // Add to root level at the position of the drop target
      const overIndex = items.findIndex((item) => getItemId(item) === overIdStr)
      if (overIndex !== -1) {
        items.splice(overIndex, 0, removed)
      } else {
        items.push(removed)
      }

      setSidebarOptimistic(items)
      debouncedUpdateSidebar({ version: SIDEBAR_VERSION, items: computedToMinimal(items) })
      return
    }

    // Case 4: Dragging from root level to a collection dropzone
    // Command palette is a global action — don't allow it inside collections
    if (!activeCollectionChild && isOverDropzone && !isDraggingCollection && activeIdStr !== 'builtin:command-palette') {
      const activeIndex = items.findIndex((item) => getItemId(item) === activeIdStr)
      if (activeIndex === -1) return

      const targetCollectionId = overIdStr.replace('dropzone:', '')
      const targetCollectionIndex = items.findIndex(
        (item): item is SidebarCollectionComputed =>
          item.type === 'collection' && item.id === targetCollectionId
      )
      if (targetCollectionIndex === -1) return

      const targetCollection = items[targetCollectionIndex] as SidebarCollectionComputed
      const [removed] = items.splice(activeIndex, 1)

      const adjustedCollectionIndex =
        activeIndex < targetCollectionIndex ? targetCollectionIndex - 1 : targetCollectionIndex
      items[adjustedCollectionIndex] = {
        ...targetCollection,
        items: [...targetCollection.items, removed as SidebarBuiltinItemComputed | SidebarFilterItemComputed],
      }

      setSidebarOptimistic(items)
      debouncedUpdateSidebar({ version: SIDEBAR_VERSION, items: computedToMinimal(items) })
      return
    }

    // Case 5: Standard root-level reorder
    const activeIndex = items.findIndex((item) => getItemId(item) === activeIdStr)
    const overIndex = items.findIndex((item) => getItemId(item) === overIdStr)

    if (activeIndex === -1 || overIndex === -1) return

    const [removed] = items.splice(activeIndex, 1)
    items.splice(overIndex, 0, removed)

    setSidebarOptimistic(items)
    debouncedUpdateSidebar({
      version: SIDEBAR_VERSION,
      items: computedToMinimal(items),
    })
  }

  // Find the active item for the drag overlay (including items inside collections)
  const activeItem = useMemo((): SidebarItemComputed | SidebarBuiltinItemComputed | SidebarFilterItemComputed | null => {
    if (!activeId || !sidebar) return null

    // Check if it's an item inside a collection
    const collectionChildInfo = parseCollectionChildId(activeId)
    if (collectionChildInfo) {
      // Find the collection and then the child within it
      const collection = sidebar.items.find(
        (item): item is SidebarCollectionComputed =>
          item.type === 'collection' && item.id === collectionChildInfo.collectionId
      )
      if (collection) {
        return collection.items.find(
          (child) => getCollectionChildId(collection.id, child) === activeId
        ) ?? null
      }
      return null
    }

    // Otherwise look at root level
    return sidebar.items.find((item) => getItemId(item) === activeId) ?? null
  }, [activeId, sidebar])

  // Render a builtin or filter item
  const renderNavItem = (
    item: SidebarBuiltinItemComputed | SidebarFilterItemComputed
  ): ReactNode => {
    const isCommandPalette = item.type === 'builtin' && item.key === 'command-palette'
    return (
      <SortableNavItem
        key={getItemId(item)}
        item={item}
        isCollapsed={isCollapsed}
        onNavClick={onNavClick}
        onEdit={item.type === 'filter' ? () => handleEditFilter(item.id) : undefined}
        onDelete={item.type === 'filter' ? () => handleDeleteFilter(item.id) : undefined}
        isDragging={activeId === getItemId(item)}
        onAction={isCommandPalette ? onOpenPalette : undefined}
        shortcut={isCommandPalette ? formatShortcut(getShortcut('app.commandPalette').keys) : undefined}
      />
    )
  }

  // Render a sidebar item based on type
  const renderItem = (item: SidebarItemComputed): ReactNode => {
    if (item.type === 'collection') {
      // When collapsed, flatten collection and render items directly
      if (isCollapsed) {
        return item.items.map((child) => renderNavItem(child))
      }
      return (
        <SortableCollectionItem
          key={getItemId(item)}
          item={item}
          isCollapsed={isCollapsed}
          isGroupCollapsed={isGroupCollapsed(item.id)}
          onToggleGroup={() => toggleGroup(item.id)}
          onNavClick={onNavClick}
          onEditFilter={handleEditFilter}
          onDeleteFilter={handleDeleteFilter}
          onEditCollection={() => handleEditCollection(item.id)}
          onRenameCollection={(newName) => renameCollection(item.id, newName)}
          onDeleteCollection={() => deleteCollection(item.id)}
          isDragging={activeId === getItemId(item)}
          activeId={activeId}
        />
      )
    }
    return renderNavItem(item)
  }

  return (
    <div className="flex h-full flex-col">
      {/* Navigation Items with Drag-and-Drop */}
      <DndContext
        sensors={sensors}
        collisionDetection={customCollisionDetection}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        <nav className={`flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-2 pt-1${isCollapsed ? ' scrollbar-none' : ''}`}>
          {/* Actions Section */}
          <div className="space-y-0.5 pb-1 border-b border-gray-200 mb-2">
            {isCollapsed ? (
              <>
                <QuickAddButton label="New Note" icon={<NoteIcon className="h-[18px] w-[18px]" />} brandColor="text-brand-note" onClick={handleQuickAddNote} isCollapsed={isCollapsed} onPrefetch={() => prefetchRoute('/app/notes/new')} />
                <QuickAddButton label="New Bookmark" icon={<BookmarkIcon className="h-[18px] w-[18px]" />} brandColor="text-brand-bookmark" onClick={handleQuickAddBookmark} isCollapsed={isCollapsed} onPrefetch={() => prefetchRoute('/app/bookmarks/new')} />
                <QuickAddButton label="New Prompt" icon={<PromptIcon className="h-[18px] w-[18px]" />} brandColor="text-brand-prompt" onClick={handleQuickAddPrompt} isCollapsed={isCollapsed} onPrefetch={() => prefetchRoute('/app/prompts/new')} />
              </>
            ) : (
              <div className="flex items-center gap-0.5">
                <QuickAddButton label="Note" icon={<NoteIcon className="h-[18px] w-[18px]" />} brandColor="text-brand-note" onClick={handleQuickAddNote} isCollapsed={false} compact onPrefetch={() => prefetchRoute('/app/notes/new')} />
                <QuickAddButton label="Bookmark" icon={<BookmarkIcon className="h-[18px] w-[18px]" />} brandColor="text-brand-bookmark" onClick={handleQuickAddBookmark} isCollapsed={false} compact onPrefetch={() => prefetchRoute('/app/bookmarks/new')} />
                <QuickAddButton label="Prompt" icon={<PromptIcon className="h-[18px] w-[18px]" />} brandColor="text-brand-prompt" onClick={handleQuickAddPrompt} isCollapsed={false} compact onPrefetch={() => prefetchRoute('/app/prompts/new')} />
              </div>
            )}

          </div>

          {/* Filters, Collections, and Command Palette (drag-and-drop) */}
          <SortableContext items={rootItemIds} strategy={verticalListSortingStrategy}>
            {sidebar?.items.map(renderItem)}
          </SortableContext>

          {/* +Filter / +Collection buttons — hidden on mobile */}
          {!isCollapsed && (
            <div className="hidden md:flex items-center gap-1 px-1 pt-1">
              <button
                onClick={handleNewFilter}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
                aria-label="New Filter"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                <span>Filter</span>
              </button>
              <button
                onClick={handleNewCollection}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
                aria-label="New Collection"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                <span>Collection</span>
              </button>
            </div>
          )}

          {/* Settings Section (collapsible, not draggable) */}
          <div className="mt-4 border-t border-gray-200 pt-3">
            {!isCollapsed && (
              <button
                type="button"
                onClick={() => toggleSection('settings')}
                className="flex w-full items-center justify-between px-3 pt-1 pb-2 text-xs font-medium text-gray-400 uppercase tracking-wider hover:text-gray-600"
                aria-expanded={expandedSections.includes('settings')}
                aria-label="Toggle settings"
              >
                <span>Settings</span>
                {expandedSections.includes('settings')
                  ? <ChevronDownIcon className="h-3 w-3" />
                  : <ChevronRightIcon className="h-3 w-3" />}
              </button>
            )}
            {(isCollapsed || expandedSections.includes('settings')) && (
              <div className="space-y-0.5">
                <SidebarNavItem
                  to="/app/settings/general"
                  label="General"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<AdjustmentsIcon className="h-[18px] w-[18px] text-gray-500" />}
                />
                <SidebarNavItem
                  to="/app/settings/account"
                  label="Account"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<UserIcon className="h-[18px] w-[18px] text-gray-500" />}
                />
                <SidebarNavItem
                  to="/app/settings/tags"
                  label="Tags"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<TagIcon className="h-[18px] w-[18px] text-gray-500" />}
                />
                <SidebarNavItem
                  to="/app/settings/tokens"
                  label="Personal Access Tokens"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<KeyIcon className="h-[18px] w-[18px] text-gray-500" />}
                />
                <SidebarNavItem
                  to="/app/settings/ai"
                  label="AI Configuration"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<SparklesIcon className="h-[18px] w-[18px] text-gray-500" />}
                />
                <SidebarNavItem
                  to="/app/settings/ai-integration"
                  label="AI Integration"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<SparklesIcon className="h-[18px] w-[18px] text-gray-500" />}
                />
                <SidebarNavItem
                  to="/app/settings/history"
                  label="Version History"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<HistoryIcon className="h-[18px] w-[18px] text-gray-500" />}
                />
                <SidebarNavItem
                  to="/app/settings/shared"
                  label="Shared Content"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<GlobeIcon className="h-[18px] w-[18px] text-gray-500" />}
                />
                <SidebarNavItem
                  to="/app/settings/faq"
                  label="FAQ"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<HelpIcon className="h-[18px] w-[18px] text-gray-500" />}
                />
                <SidebarNavItem
                  to="/docs"
                  label="Docs"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<HelpIcon className="h-[18px] w-[18px] text-gray-500" />}
                  trailingIcon={<ExternalLinkIcon className="h-3 w-3 text-gray-400" />}
                  external
                />
                <SidebarNavItem
                  to="/docs/extensions/chrome"
                  label="Chrome Extension"
                  isCollapsed={isCollapsed}
                  onClick={onNavClick}
                  icon={<ChromeMonoIcon className="h-[18px] w-[18px] text-gray-500" />}
                  trailingIcon={<ExternalLinkIcon className="h-3 w-3 text-gray-400" />}
                  external
                />
              </div>
            )}
          </div>
        </nav>

        {/* Drag Overlay */}
        <DragOverlay>
          {activeItem && (
            <div className="rounded-lg bg-white shadow-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">
                {activeItem.name}
              </span>
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {/* User Section */}
      <div className={`border-t border-gray-200 px-2 shrink-0 flex items-center overflow-hidden ${isCollapsed ? 'h-20 py-2' : 'h-12'}`}>
        <SidebarUserSection isCollapsed={isCollapsed} onToggleCollapse={toggleCollapse} />
      </div>

      {/* Filter Modal */}
      <FilterModal
        isOpen={isFilterModalOpen}
        onClose={() => {
          setIsFilterModalOpen(false)
          setEditingFilter(undefined)
        }}
        filter={editingFilter}
        tagSuggestions={tags}
        onCreate={handleCreateFilter}
        onUpdate={handleUpdateFilter}
      />

      {/* Collection Modal */}
      <CollectionModal
        isOpen={isCollectionModalOpen}
        onClose={() => {
          setIsCollectionModalOpen(false)
          setEditingCollection(undefined)
        }}
        collection={editingCollection}
        availableFilters={getAvailableFiltersForCollection(editingCollection?.id)}
        onCreate={createCollection}
        onUpdate={updateCollection}
      />
    </div>
  )
}

function QuickAddButton({
  label,
  icon,
  brandColor,
  onClick,
  isCollapsed,
  compact,
  onPrefetch,
}: {
  label: string
  icon: ReactNode
  brandColor: string
  onClick: () => void
  isCollapsed: boolean
  compact?: boolean
  onPrefetch?: () => void
}): ReactNode {
  if (isCollapsed) {
    return (
      <div className="relative w-full min-w-0 overflow-hidden">
        <Tooltip content={label} compact position="right" className="w-full">
          <button
            onClick={onClick}
            onMouseEnter={onPrefetch}
            onFocus={onPrefetch}
            className={`flex w-full items-center justify-center rounded-lg px-3 h-[32px] text-sm ${brandColor} transition-colors hover:bg-gray-100 focus:outline-none`}
            aria-label={label}
          >
            <span className="-translate-x-[1px]"><IconWithBadge>{icon}</IconWithBadge></span>
          </button>
        </Tooltip>
      </div>
    )
  }

  if (compact) {
    return (
      <button
        onClick={onClick}
        onMouseEnter={onPrefetch}
        onFocus={onPrefetch}
        className="flex flex-1 items-center justify-center gap-2 rounded-lg h-[32px] text-xs text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 focus:outline-none"
        aria-label={`New ${label}`}
      >
        <span className={`flex-shrink-0 ${brandColor}`}>
          <IconWithBadge>{icon}</IconWithBadge>
        </span>
        <span className="truncate">{label}</span>
      </button>
    )
  }

  return (
    <div className="relative w-full min-w-0 overflow-hidden">
      <button
        onClick={onClick}
        onMouseEnter={onPrefetch}
        onFocus={onPrefetch}
        className="flex w-full items-center gap-2 rounded-lg px-3 h-[32px] text-sm text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 focus:outline-none"
        aria-label={label}
      >
        <span className={`flex-shrink-0 ${brandColor}`}>
          <IconWithBadge>{icon}</IconWithBadge>
        </span>
        <span className="flex-1 truncate min-w-0 text-left">{label}</span>
      </button>
    </div>
  )
}

interface SidebarProps {
  onOpenPalette?: () => void
}

export function Sidebar({ onOpenPalette }: SidebarProps): ReactNode {
  const { isCollapsed, isMobileOpen, toggleMobile, closeMobile } = useSidebarStore()

  return (
    <>
      {/* Mobile menu button - bottom left, hidden when sidebar is open */}
      {!isMobileOpen && (
        <button
          onClick={toggleMobile}
          className="fixed left-4 bottom-4 z-50 rounded-lg bg-white p-2 shadow-md md:hidden"
          aria-label="Open menu"
        >
          <MenuIcon />
        </button>
      )}

      {/* Mobile backdrop */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-gray-900/20 backdrop-blur-sm md:hidden"
          onClick={closeMobile}
        />
      )}

      {/* Mobile sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-72 transform bg-white shadow-lg transition-transform md:hidden ${
          isMobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-full flex flex-col">
          <div className="flex-1 overflow-hidden">
            <SidebarContent isCollapsed={false} onNavClick={closeMobile} onOpenPalette={onOpenPalette} />
          </div>
          {/* Mobile close button - chevron at bottom matching desktop style */}
          <div className="border-t border-gray-200 px-2 py-2 shrink-0">
            <button
              onClick={closeMobile}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700"
            >
              <CollapseIcon className="h-4 w-4" />
              <span>Close menu</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Desktop sidebar */}
      <aside
        id={DESKTOP_SIDEBAR_ID}
        className={`hidden h-dvh flex-shrink-0 border-r border-gray-200 bg-white transition-all md:block ${
          isCollapsed ? 'w-12' : 'w-72'
        }`}
      >
        <div className="h-full overflow-hidden">
          <SidebarContent isCollapsed={isCollapsed} onOpenPalette={onOpenPalette} />
        </div>
      </aside>
    </>
  )
}
