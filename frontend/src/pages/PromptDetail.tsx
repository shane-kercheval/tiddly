/**
 * Prompt detail page - handles create and edit modes.
 *
 * Route: /app/prompts/:id (where id="new" for create, UUID for edit)
 * A single route entry is used intentionally — see App.tsx comment.
 */
import { useState, useEffect, useCallback } from 'react'
import type { ReactNode } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { Prompt as PromptComponent, SaveError } from '../components/Prompt'
import { ShareControl } from '../components/ShareControl'
import { applyShareFields } from '../hooks/useShareMutations'
import { HistorySidebar } from '../components/HistorySidebar'
import { ContentAreaSpinner, ErrorState } from '../components/ui'
import { usePrompts } from '../hooks/usePrompts'
import { useReturnNavigation } from '../hooks/useReturnNavigation'
import { useOwnedLocationState, withPageOwner } from '../hooks/useOwnedLocationState'
import { useLinkedNavigation } from '../hooks/useLinkedNavigation'
import {
  useCreatePrompt,
  useUpdatePrompt,
  useDeletePrompt,
  useRestorePrompt,
  useArchivePrompt,
  useUnarchivePrompt,
} from '../hooks/usePromptMutations'
import { useTagsStore } from '../stores/tagsStore'
import { useAIAvailability } from '../hooks/useAIAvailability'
import { useTagFilterStore } from '../stores/tagFilterStore'
import { useUIPreferencesStore } from '../stores/uiPreferencesStore'
import { useRightSidebarStore } from '../stores/rightSidebarStore'
import { usePageTitle } from '../hooks/usePageTitle'
import type { Prompt as PromptType, PromptCreate, PromptUpdate, RelationshipInputPayload } from '../types'
import type { LinkedItem } from '../utils/relationships'
import { isEffectivelyArchived, isNotFoundError } from '../utils'

type PromptViewState = 'active' | 'archived' | 'deleted'

/**
 * Determine the view state of a prompt based on its data.
 */
function getPromptViewState(prompt: PromptType): PromptViewState {
  if (prompt.deleted_at) return 'deleted'
  if (isEffectivelyArchived(prompt.archived_at)) return 'archived'
  return 'active'
}

/**
 * PromptDetail handles viewing, editing, and creating prompts.
 */
export function PromptDetail(): ReactNode {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()

  // Determine if this is create mode
  const isCreate = !id || id === 'new'
  const promptId = !isCreate ? id : undefined
  const isValidId = promptId !== undefined && promptId.length > 0

  // State
  const [prompt, setPrompt] = useState<PromptType | null>(null)
  const [isLoading, setIsLoading] = useState(!isCreate)
  const [error, setError] = useState<string | null>(null)

  // History sidebar state (managed in store so Layout can apply margin)
  const showHistory = useRightSidebarStore((state) => state.activePanel === 'history')
  const setActivePanel = useRightSidebarStore((state) => state.setActivePanel)

  // Get navigation state
  const locationState = useOwnedLocationState<{
    initialTags?: string[]
    prompt?: PromptType
    fromCreate?: boolean
    initialRelationships?: RelationshipInputPayload[]
    initialLinkedItems?: LinkedItem[]
    returnTo?: string
  }>()
  // Pre-populate tags from the 'active' view (most common originating context)
  const selectedTags = useTagFilterStore((state) => state.getSelectedTags('active'))
  const initialTags = locationState?.initialTags ?? (selectedTags.length > 0 ? selectedTags : undefined)
  // Prompt passed via navigation state (used after create to avoid refetch)
  const passedPrompt = locationState?.prompt

  // Navigation
  const { navigateBack } = useReturnNavigation()
  const queryClient = useQueryClient()

  // Hooks
  const { fetchPrompt, trackPromptUsage } = usePrompts()
  const handleNavigateToLinked = useLinkedNavigation()
  const { tags: tagSuggestions } = useTagsStore()
  const { available: aiAvailable } = useAIAvailability()
  const fullWidthLayout = useUIPreferencesStore((state) => state.fullWidthLayout)
  const createMutation = useCreatePrompt()
  const updateMutation = useUpdatePrompt()
  const deleteMutation = useDeletePrompt()
  const restoreMutation = useRestorePrompt()
  const archiveMutation = useArchivePrompt()
  const unarchiveMutation = useUnarchivePrompt()

  // Derive view state from prompt
  const viewState: PromptViewState = prompt ? getPromptViewState(prompt) : 'active'

  usePageTitle(isCreate ? 'New Prompt' : prompt?.title || prompt?.name || undefined)

  // Fetch prompt on mount (for existing prompts)
  useEffect(() => {
    if (isCreate) {
      setPrompt(null)
      setError(null)
      setIsLoading(false)
      return
    }

    if (!isValidId) {
      setError('This prompt does not exist')
      setIsLoading(false)
      return
    }

    // If prompt was passed via navigation state (after create), use it directly
    if (passedPrompt && passedPrompt.id === promptId) {
      setPrompt(passedPrompt)
      setIsLoading(false)
      trackPromptUsage(promptId!)
      return
    }

    const loadPrompt = async (): Promise<void> => {
      setIsLoading(true)
      setError(null)
      try {
        const fetchedPrompt = await fetchPrompt(promptId!)
        setPrompt(fetchedPrompt)
        trackPromptUsage(promptId!)
      } catch (err) {
        setError(isNotFoundError(err) ? 'This prompt does not exist' : (err instanceof Error ? err.message : 'Something went wrong'))
      } finally {
        setIsLoading(false)
      }
    }

    loadPrompt()
  }, [isCreate, promptId, isValidId, fetchPrompt, trackPromptUsage, passedPrompt])

  // Navigation helper
  const handleBack = useCallback((): void => {
    navigateBack()
  }, [navigateBack])

  // Helper to check if error is a 409 NAME_CONFLICT and throw SaveError
  // Returns true if it's a version conflict (component handles with ConflictDialog)
  const handleNameConflict = (err: unknown): boolean => {
    if (err && typeof err === 'object' && 'response' in err) {
      const axiosError = err as {
        response?: {
          status?: number
          data?: {
            detail?: string | { message?: string; error_code?: string; error?: string }
          }
        }
      }
      if (axiosError.response?.status === 409) {
        const detail = axiosError.response.data?.detail
        // Version conflict (optimistic locking) - let component handle with ConflictDialog
        if (typeof detail === 'object' && detail?.error === 'conflict') {
          return true
        }
        // Name conflict - throw SaveError for field-specific error display
        let message = 'A prompt with this name already exists'
        if (typeof detail === 'string') {
          message = detail
        } else if (typeof detail === 'object' && detail?.message) {
          message = detail.message
        }
        throw new SaveError(message, { name: message })
      }
    }
    return false
  }

  // Action handlers
  const handleSave = useCallback(
    async (data: PromptCreate | PromptUpdate): Promise<void> => {
      if (isCreate) {
        try {
          const createdPrompt = await createMutation.mutateAsync(data as PromptCreate)
          // Navigate to the new prompt's URL, passing the prompt to avoid refetch
          // Preserve returnTo so Close still navigates back to the source entity (e.g. quick-create flow)
          navigate(`/app/prompts/${createdPrompt.id}`, {
            replace: true,
            state: withPageOwner({ prompt: createdPrompt, fromCreate: true, returnTo: locationState?.returnTo }),
          })
        } catch (err) {
          handleNameConflict(err)
          const message = err instanceof Error ? err.message : 'Failed to create prompt'
          toast.error(message)
          throw err
        }
      } else if (promptId) {
        try {
          const updatedPrompt = await updateMutation.mutateAsync({
            id: promptId,
            data: data as PromptUpdate,
          })
          setPrompt(updatedPrompt)
          // Invalidate history cache so sidebar shows latest version when opened
          queryClient.invalidateQueries({ queryKey: ['history', 'prompt', promptId] })
        } catch (err) {
          // Returns true for version conflict - component handles with ConflictDialog
          if (handleNameConflict(err)) {
            throw err
          }
          const message = err instanceof Error ? err.message : 'Failed to save prompt'
          toast.error(message)
          throw err
        }
      }
    },
    [isCreate, promptId, createMutation, updateMutation, navigate, queryClient, locationState?.returnTo]
  )

  const handleArchive = useCallback(async (): Promise<void> => {
    if (!promptId) return
    navigateBack()
    try {
      await archiveMutation.mutateAsync(promptId)
    } catch {
      toast.error('Failed to archive prompt')
    }
  }, [promptId, archiveMutation, navigateBack])

  const handleUnarchive = useCallback(async (): Promise<void> => {
    if (!promptId) return
    navigateBack()
    try {
      await unarchiveMutation.mutateAsync(promptId)
    } catch {
      toast.error('Failed to unarchive prompt')
    }
  }, [promptId, unarchiveMutation, navigateBack])

  const handleDelete = useCallback(async (): Promise<void> => {
    if (!promptId) return
    navigateBack()
    try {
      await deleteMutation.mutateAsync({ id: promptId, permanent: viewState === 'deleted' })
    } catch {
      toast.error('Failed to delete prompt')
    }
  }, [promptId, viewState, deleteMutation, navigateBack])

  const handleRestore = useCallback(async (): Promise<void> => {
    if (!promptId) return
    navigateBack()
    try {
      await restoreMutation.mutateAsync(promptId)
    } catch {
      toast.error('Failed to restore prompt')
    }
  }, [promptId, restoreMutation, navigateBack])

  // Refresh handler for stale check - returns true on success, false on failure
  const handleRefresh = useCallback(async (): Promise<PromptType | null> => {
    if (!promptId) return null
    try {
      // skipCache: true ensures we bypass Safari's aggressive caching
      const refreshedPrompt = await fetchPrompt(promptId, { skipCache: true })
      setPrompt(refreshedPrompt)
      // Invalidate history cache so sidebar shows latest version when opened
      queryClient.invalidateQueries({ queryKey: ['history', 'prompt', promptId] })
      return refreshedPrompt
    } catch {
      toast.error('Failed to refresh prompt')
      return null
    }
  }, [promptId, fetchPrompt, queryClient])

  // History sidebar handlers
  const handleShowHistory = useCallback((): void => {
    setActivePanel('history')
  }, [setActivePanel])

  const handleHistoryRestored = useCallback(async (): Promise<void> => {
    // Refresh the prompt after a restore to show the restored content
    if (promptId) {
      const refreshedPrompt = await fetchPrompt(promptId, { skipCache: true })
      setPrompt(refreshedPrompt)
      toast.success('Prompt restored to previous version')
    }
  }, [promptId, fetchPrompt])

  // Render loading state
  if (isLoading) {
    return <ContentAreaSpinner label="Loading prompt..." />
  }

  // Render error state
  if (error) {
    return <ErrorState message={error} onRetry={() => navigate(0)} />
  }

  // Use passedPrompt if prompt state hasn't been set yet (avoids flash during navigation)
  const effectivePrompt = prompt ?? passedPrompt
  if (!isCreate && !effectivePrompt) {
    return <ErrorState message="Prompt not found" />
  }

  // Share control: existing, non-trashed items only (a soft-deleted item 404s
  // publicly, so sharing it would mint a dead link; a new item has no id).
  const shareControl = effectivePrompt && !isCreate && viewState !== 'deleted'
    ? (
      <ShareControl
        type="prompts"
        item={effectivePrompt}
        onShareStateChanged={(updated) => setPrompt((prev) => applyShareFields(prev ?? effectivePrompt, updated))}
        disabled={createMutation.isPending || updateMutation.isPending}
      />
    )
    : undefined

  // Single render path for both create and edit modes.
  // No key prop — the component stays mounted across the create→edit transition
  // (when onSave navigates from /prompts/new to /prompts/:id), preserving CodeMirror
  // state (focus, cursor, scroll, undo). Document switching between different
  // existing prompts is handled by the sync effect + ContentEditor key inside Prompt.tsx.
  return (
    <>
      <PromptComponent
        prompt={effectivePrompt ?? undefined}
        shareControl={shareControl}
        tagSuggestions={tagSuggestions}
        onSave={handleSave}
        onClose={handleBack}
        isSaving={createMutation.isPending || updateMutation.isPending}
        initialTags={initialTags}
        onArchive={!isCreate && viewState === 'active' ? handleArchive : undefined}
        onUnarchive={!isCreate && viewState === 'archived' ? handleUnarchive : undefined}
        onDelete={!isCreate ? handleDelete : undefined}
        onRestore={!isCreate && viewState === 'deleted' ? handleRestore : undefined}
        viewState={viewState}
        fullWidth={fullWidthLayout}
        onRefresh={!isCreate ? handleRefresh : undefined}
        onShowHistory={!isCreate ? handleShowHistory : undefined}
        onNavigateToLinked={handleNavigateToLinked}
        initialRelationships={locationState?.initialRelationships}
        initialLinkedItems={locationState?.initialLinkedItems}
        showTocToggle={!isCreate}
        fromCreate={locationState?.fromCreate}
        aiAvailable={aiAvailable}
      />
      {showHistory && promptId && (
        <HistorySidebar
          key={`history-${promptId}`}
          entityType="prompt"
          entityId={promptId}
          onClose={() => setActivePanel(null)}
          onRestored={handleHistoryRestored}
          isDeleted={viewState === 'deleted'}
        />
      )}
    </>
  )
}
