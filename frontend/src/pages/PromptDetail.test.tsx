/**
 * Tests for PromptDetail page.
 *
 * Tests the unified Prompt component for creating and editing prompts.
 * The unified component is always editable - there's no separate view/edit mode.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, Link, RouterProvider, createMemoryRouter } from 'react-router-dom'
import { PromptDetail } from './PromptDetail'
import { withPageOwner } from '../hooks/useOwnedLocationState'
import { setPageOwnerForTests } from '../utils/pageSession'
import type { Prompt, PromptCreate } from '../types'

// Mock toast
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

// Mock @tanstack/react-query's useQueryClient
const mockInvalidateQueries = vi.fn()
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return {
    ...actual,
    useQueryClient: () => ({
      invalidateQueries: mockInvalidateQueries,
    }),
  }
})

// Mock ShareControl — it uses react-query mutations (its own tests cover it);
// stub it out so these page tests don't need a real QueryClient context.
vi.mock('../components/ShareControl', () => ({
  ShareControl: () => null,
}))

// Mock AI availability (avoids QueryClient dependency)
vi.mock('../hooks/useAIAvailability', () => ({
  useAIAvailability: () => ({ available: false, remainingPerDay: 0, limitPerDay: 0, resetsAt: null, isLoading: false, error: null }),
  aiHealthKeys: { all: ['ai-health'] as const, user: (id: string) => ['ai-health', id] as const },
}))

// Mock prompt data
const mockPrompt: Prompt = {
  id: '1',
  name: 'code-review',
  title: 'Code Review Template',
  description: 'A prompt for reviewing code',
  content: '# Review\n\nPlease review {{ code }}',
  arguments: [
    { name: 'code', description: 'The code to review', required: true },
  ],
  tags: ['code', 'review'],
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
  last_used_at: '2024-01-01T00:00:00Z',
  deleted_at: null,
  archived_at: null,
  content_preview: null,
  is_public: false,
  public_token: null,
}

// Mock hooks
const mockFetchPrompt = vi.fn()
const mockTrackPromptUsage = vi.fn()
const mockCreateMutateAsync = vi.fn()
const mockUpdateMutateAsync = vi.fn()
const mockDeleteMutateAsync = vi.fn()
const mockArchiveMutateAsync = vi.fn()
const mockUnarchiveMutateAsync = vi.fn()
const mockRestoreMutateAsync = vi.fn()
const mockNavigate = vi.fn()

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

vi.mock('../hooks/usePrompts', () => ({
  usePrompts: () => ({
    fetchPrompt: mockFetchPrompt,
    trackPromptUsage: mockTrackPromptUsage,
  }),
}))

vi.mock('../hooks/usePromptMutations', () => ({
  useCreatePrompt: () => ({
    mutateAsync: mockCreateMutateAsync,
    isPending: false,
  }),
  useUpdatePrompt: () => ({
    mutateAsync: mockUpdateMutateAsync,
    isPending: false,
  }),
  useDeletePrompt: () => ({
    mutateAsync: mockDeleteMutateAsync,
  }),
  useRestorePrompt: () => ({
    mutateAsync: mockRestoreMutateAsync,
  }),
  useArchivePrompt: () => ({
    mutateAsync: mockArchiveMutateAsync,
  }),
  useUnarchivePrompt: () => ({
    mutateAsync: mockUnarchiveMutateAsync,
  }),
}))

vi.mock('../stores/tagsStore', () => ({
  useTagsStore: () => ({
    tags: [
      { name: 'code', content_count: 5, filter_count: 0 },
      { name: 'review', content_count: 3, filter_count: 0 },
    ],
  }),
}))

vi.mock('../stores/tagFilterStore', () => ({
  useTagFilterStore: Object.assign(
    (selector?: (state: Record<string, unknown>) => unknown) => {
      const state = {
        getSelectedTags: () => [],
        addTag: vi.fn(),
      }
      return selector ? selector(state) : state
    },
    {
      getState: () => ({
        getSelectedTags: () => [],
        addTag: vi.fn(),
      }),
    }
  ),
}))

vi.mock('../stores/uiPreferencesStore', () => ({
  useUIPreferencesStore: (selector: (state: { fullWidthLayout: boolean }) => boolean) =>
    selector({ fullWidthLayout: false }),
}))

// Mock content query hook (used by LinkedContentChips inline search)
vi.mock('../hooks/useContentQuery', () => ({
  useContentQuery: () => ({ data: null, isFetching: false }),
  contentKeys: { all: ['content'], lists: () => ['content', 'list'], view: () => ['content', 'list', 'active'], list: () => ['content', 'list', 'active'] },
}))

// Mock useBookmarks (used by useLinkedNavigation for trackBookmarkUsage)
vi.mock('../hooks/useBookmarks', () => ({
  useBookmarks: () => ({
    trackBookmarkUsage: vi.fn(),
  }),
}))

// Mock extractTemplateVariables to avoid validation failures from DEFAULT_PROMPT_CONTENT
// The default content has template variables like {{ code_snippet }} which would fail validation
vi.mock('../utils/extractTemplateVariables', () => ({
  extractTemplateVariables: () => ({ variables: new Set<string>(), error: undefined }),
}))

// Mock ContentEditor to avoid Milkdown timer issues in tests
// Milkdown's internal timers try to call removeEventListener after test environment teardown
vi.mock('../components/ContentEditor', () => ({
  ContentEditor: ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) => (
    <textarea
      data-testid="content-editor"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
    />
  ),
}))

// Single route entry matches actual App.tsx — separate entries would mask remount bugs
function renderWithRouter(initialRoute: string): void {
  render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <Routes>
        <Route path="/app/prompts/:id" element={<PromptDetail />} />
        <Route path="/app/prompts" element={<div>Prompts List</div>} />
      </Routes>
    </MemoryRouter>
  )
}

describe('PromptDetail page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchPrompt.mockResolvedValue(mockPrompt)
    // Clear any localStorage drafts
    localStorage.clear()
  })

  describe('create mode', () => {
    it('should render create form for /app/prompts/new', async () => {
      renderWithRouter('/app/prompts/new')

      await waitFor(() => {
        // Create mode shows the unified Prompt component with Close button
        expect(screen.getByText('Close')).toBeInTheDocument()
      })
    })

    it('should not fetch prompt in create mode', async () => {
      renderWithRouter('/app/prompts/new')

      await waitFor(() => {
        expect(screen.getByText('Close')).toBeInTheDocument()
      })

      expect(mockFetchPrompt).not.toHaveBeenCalled()
    })

    it('should have close button in create mode', async () => {
      renderWithRouter('/app/prompts/new')

      await waitFor(() => {
        expect(screen.getByText('Close')).toBeInTheDocument()
      })
    })

    it('should show name input field', async () => {
      renderWithRouter('/app/prompts/new')

      await waitFor(() => {
        expect(screen.getByPlaceholderText('prompt-name')).toBeInTheDocument()
      })
    })

    it('should show Create button when form is dirty and valid', async () => {
      const user = userEvent.setup()
      renderWithRouter('/app/prompts/new')

      await waitFor(() => {
        expect(screen.getByPlaceholderText('prompt-name')).toBeInTheDocument()
      })

      // Type in name to make form dirty (need valid name format)
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-new-prompt')

      await waitFor(() => {
        expect(screen.getByText('Create')).toBeInTheDocument()
      })
    })

    it('should show Discard? confirmation when Close is clicked with dirty form', async () => {
      const user = userEvent.setup()
      renderWithRouter('/app/prompts/new')

      await waitFor(() => {
        expect(screen.getByPlaceholderText('prompt-name')).toBeInTheDocument()
      })

      // Type in name to make form dirty
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-new-prompt')

      // Click Close to trigger confirmation
      await user.click(screen.getByText('Close'))

      await waitFor(() => {
        expect(screen.getByText('Discard?')).toBeInTheDocument()
      })
    })
  })

  describe('existing prompt', () => {
    it('should fetch prompt by ID', async () => {
      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(mockFetchPrompt).toHaveBeenCalledWith('1')
      })
    })

    it('should track prompt usage', async () => {
      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(mockTrackPromptUsage).toHaveBeenCalledWith('1')
      })
    })

    it('should render prompt name in editable field', async () => {
      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByDisplayValue('code-review')).toBeInTheDocument()
      })
    })

    it('should render prompt title in editable field', async () => {
      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByDisplayValue('Code Review Template')).toBeInTheDocument()
      })
    })

    it('should render prompt description', async () => {
      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByText('A prompt for reviewing code')).toBeInTheDocument()
      })
    })

    it('should render prompt tags', async () => {
      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByText('code')).toBeInTheDocument()
        expect(screen.getByText('review')).toBeInTheDocument()
      })
    })

    it('should show Close button', async () => {
      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByText('Close')).toBeInTheDocument()
      })
    })

    it('should show archive button for active prompts', async () => {
      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByText('Archive')).toBeInTheDocument()
      })
    })

    it('should show Save button when form is dirty', async () => {
      const user = userEvent.setup()
      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByDisplayValue('code-review')).toBeInTheDocument()
      })

      // Modify name to make form dirty
      await user.clear(screen.getByDisplayValue('code-review'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'updated-name')

      await waitFor(() => {
        expect(screen.getByText('Save')).toBeInTheDocument()
      })
    })
  })

  describe('archived prompt', () => {
    it('should show restore button for archived prompts', async () => {
      const archivedPrompt = { ...mockPrompt, archived_at: '2024-01-02T00:00:00Z' }
      mockFetchPrompt.mockResolvedValue(archivedPrompt)

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /restore/i })).toBeInTheDocument()
      })
    })

    it('should not show archive button for archived prompts', async () => {
      const archivedPrompt = { ...mockPrompt, archived_at: '2024-01-02T00:00:00Z' }
      mockFetchPrompt.mockResolvedValue(archivedPrompt)

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByDisplayValue('Code Review Template')).toBeInTheDocument()
      })

      expect(screen.queryByRole('button', { name: /^archive$/i })).not.toBeInTheDocument()
    })
  })

  describe('deleted prompt', () => {
    it('should show restore button for deleted prompts', async () => {
      const deletedPrompt = { ...mockPrompt, deleted_at: '2024-01-02T00:00:00Z' }
      mockFetchPrompt.mockResolvedValue(deletedPrompt)

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /restore/i })).toBeInTheDocument()
      })
    })

    it('should show read-only banner for deleted prompts', async () => {
      const deletedPrompt = { ...mockPrompt, deleted_at: '2024-01-02T00:00:00Z' }
      mockFetchPrompt.mockResolvedValue(deletedPrompt)

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByText(/in trash and cannot be edited/i)).toBeInTheDocument()
      })
    })

    it('should show delete permanently button for deleted prompts', async () => {
      const deletedPrompt = { ...mockPrompt, deleted_at: '2024-01-02T00:00:00Z' }
      mockFetchPrompt.mockResolvedValue(deletedPrompt)

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /delete permanently/i })).toBeInTheDocument()
      })
    })
  })

  describe('error handling', () => {
    it('should show error state when prompt fetch fails', async () => {
      mockFetchPrompt.mockRejectedValue(new Error('Network error'))

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByText('Network error')).toBeInTheDocument()
      })
    })

    it('should show error when API returns not found', async () => {
      const notFoundError = { response: { status: 404 } }
      mockFetchPrompt.mockRejectedValue(notFoundError)
      renderWithRouter('/app/prompts/invalid-uuid')

      await waitFor(() => {
        expect(screen.getByText('This prompt does not exist')).toBeInTheDocument()
      })
    })

    it('should show validation error on name field when 409 NAME_CONFLICT is returned', async () => {
      const user = userEvent.setup()
      const conflictError = {
        response: {
          status: 409,
          data: {
            detail: {
              message: "A prompt with name 'my-prompt' already exists",
              error_code: 'NAME_CONFLICT',
            },
          },
        },
      }
      mockCreateMutateAsync.mockRejectedValue(conflictError)

      renderWithRouter('/app/prompts/new')

      await waitFor(() => {
        expect(screen.getByPlaceholderText('prompt-name')).toBeInTheDocument()
      })

      // Fill in the form
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-prompt')

      // Click Create
      await user.click(screen.getByText('Create'))

      // Should show validation error on name field
      await waitFor(() => {
        expect(screen.getByText("A prompt with name 'my-prompt' already exists")).toBeInTheDocument()
      })
    })
  })

  describe('loading state', () => {
    it('should show loading spinner while fetching prompt', async () => {
      mockFetchPrompt.mockImplementation(() => new Promise(() => {})) // Never resolves

      renderWithRouter('/app/prompts/1')

      expect(screen.getByText('Loading prompt...')).toBeInTheDocument()
    })
  })

  describe('navigation', () => {
    it('should navigate to list when Close is clicked', async () => {
      const user = userEvent.setup()

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByText('Close')).toBeInTheDocument()
      })

      await user.click(screen.getByText('Close'))

      expect(mockNavigate).toHaveBeenCalledWith('/app/content')
    })
  })

  describe('optimistic navigation', () => {
    it('should navigate immediately on archive', async () => {
      const user = userEvent.setup()
      mockArchiveMutateAsync.mockResolvedValue({ ...mockPrompt, archived_at: '2024-01-02T00:00:00Z' })

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByLabelText('Archive')).toBeInTheDocument()
      })

      await user.click(screen.getByLabelText('Archive'))

      expect(mockNavigate).toHaveBeenCalledWith('/app/content')
      expect(mockArchiveMutateAsync).toHaveBeenCalledWith('1')
    })

    it('should navigate immediately on delete', async () => {
      const user = userEvent.setup()
      mockDeleteMutateAsync.mockResolvedValue(undefined)

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /delete/i })).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: /delete/i }))

      expect(mockNavigate).toHaveBeenCalledWith('/app/content')
      expect(mockDeleteMutateAsync).toHaveBeenCalledWith({ id: '1', permanent: false })
    })

    it('should navigate immediately on restore from deleted', async () => {
      const user = userEvent.setup()
      const deletedPrompt = { ...mockPrompt, deleted_at: '2024-01-02T00:00:00Z' }
      mockFetchPrompt.mockResolvedValue(deletedPrompt)
      mockRestoreMutateAsync.mockResolvedValue({ ...mockPrompt, deleted_at: null })

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /restore/i })).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: /restore/i }))

      expect(mockNavigate).toHaveBeenCalledWith('/app/content')
      expect(mockRestoreMutateAsync).toHaveBeenCalledWith('1')
    })

    it('should navigate immediately on unarchive', async () => {
      const user = userEvent.setup()
      const archivedPrompt = { ...mockPrompt, archived_at: '2024-01-02T00:00:00Z' }
      mockFetchPrompt.mockResolvedValue(archivedPrompt)
      mockUnarchiveMutateAsync.mockResolvedValue({ ...mockPrompt, archived_at: null })

      renderWithRouter('/app/prompts/1')

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /restore/i })).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: /restore/i }))

      expect(mockNavigate).toHaveBeenCalledWith('/app/content')
      expect(mockUnarchiveMutateAsync).toHaveBeenCalledWith('1')
    })
  })

  describe('create then stay on page', () => {
    beforeEach(() => {
      setPageOwnerForTests('userA')
    })

    it('keeps the editor and leaves no draft under either key after the first save of a new prompt', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
        mockCreateMutateAsync.mockImplementation(async (data: PromptCreate) => ({
          ...mockPrompt,
          id: 'new-prompt-id',
          name: data.name,
          title: data.title ?? '',
          description: data.description ?? '',
          content: data.content ?? '',
          arguments: data.arguments ?? [],
          tags: data.tags ?? [],
        }))
        const router = createMemoryRouter(
          [{ path: '/app/prompts/:id', element: <PromptDetail /> }],
          { initialEntries: ['/app/prompts/new'] },
        )
        // The page navigates inside onSave; a real router runs that navigation in the order the app does.
        mockNavigate.mockImplementation((to: string, options?: object) => router.navigate(to, options))
        render(<RouterProvider router={router} />)

        await user.type(screen.getByPlaceholderText('prompt-name'), 'typed-prompt')
        await user.type(screen.getByTestId('content-editor'), ' Typed content')
        act(() => { vi.advanceTimersByTime(2100) })
        expect(localStorage.getItem('tiddly:u:userA:draft:prompt:new')).not.toBeNull()
        const editor = screen.getByTestId('content-editor')
        const typedContent = (editor as HTMLTextAreaElement).value

        await user.click(screen.getByRole('button', { name: 'Create' }))

        await waitFor(() => expect(router.state.location.pathname).toBe('/app/prompts/new-prompt-id'))
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled())
        expect(screen.getByTestId('content-editor')).toBe(editor)
        expect(screen.getByTestId('content-editor')).toHaveValue(typedContent)
        expect(screen.getByPlaceholderText('prompt-name')).toHaveValue('typed-prompt')
        expect(localStorage.getItem('tiddly:u:userA:draft:prompt:new')).toBeNull()
        expect(localStorage.getItem('tiddly:u:userA:draft:prompt:new-prompt-id')).toBeNull()
      } finally {
        vi.useRealTimers()
        // clearAllMocks keeps implementations, so later tests would otherwise call this test's router.
        mockNavigate.mockReset()
      }
    })

    it('should navigate to prompt URL with state after creating', async () => {
      const user = userEvent.setup()
      const createdPrompt = { ...mockPrompt, id: 'new-prompt-id', name: 'new-prompt' }
      mockCreateMutateAsync.mockResolvedValue(createdPrompt)

      renderWithRouter('/app/prompts/new')

      await waitFor(() => {
        expect(screen.getByPlaceholderText('prompt-name')).toBeInTheDocument()
      })

      // Fill in required fields (name and content)
      await user.type(screen.getByPlaceholderText('prompt-name'), 'new-prompt')

      // Wait for Create button to be enabled (form is dirty and valid)
      const createButton = await waitFor(() => {
        const button = screen.getByText('Create').closest('button')
        expect(button).not.toBeDisabled()
        return button!
      })

      // Submit the form by clicking the button
      await user.click(createButton)

      // Wait for mutation to be called and navigate to happen
      await waitFor(() => {
        expect(mockCreateMutateAsync).toHaveBeenCalled()
      })

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith(
          '/app/prompts/new-prompt-id',
          {
            replace: true,
            state: { prompt: createdPrompt, fromCreate: true, pageOwner: 'userA' },
          }
        )
      })
    })

    it('should use prompt from location state instead of fetching', async () => {
      const passedPrompt = { ...mockPrompt, id: '123', name: 'passed-prompt' }

      render(
        <MemoryRouter
          initialEntries={[{ pathname: '/app/prompts/123', state: withPageOwner({ prompt: passedPrompt }) }]}
        >
          <Routes>
            <Route path="/app/prompts/:id" element={<PromptDetail />} />
          </Routes>
        </MemoryRouter>
      )

      // Should immediately display the passed prompt without error flash
      // This must NOT use waitFor - we're testing there's no flash before state syncs
      expect(screen.queryByText('Prompt not found')).not.toBeInTheDocument()
      expect(screen.getByDisplayValue('passed-prompt')).toBeInTheDocument()

      // Should NOT have called fetchPrompt since we passed the prompt
      expect(mockFetchPrompt).not.toHaveBeenCalled()

      // Should still track usage
      expect(mockTrackPromptUsage).toHaveBeenCalledWith('123')
    })

    it('should fetch the prompt and not render a prompt that another account stamped', async () => {
      const passedPrompt = { ...mockPrompt, id: '123', title: "Another account's prompt" }

      render(
        <MemoryRouter
          initialEntries={[{ pathname: '/app/prompts/123', state: { prompt: passedPrompt, pageOwner: 'userB' } }]}
        >
          <Routes>
            <Route path="/app/prompts/:id" element={<PromptDetail />} />
          </Routes>
        </MemoryRouter>
      )

      expect(screen.queryByDisplayValue("Another account's prompt")).not.toBeInTheDocument()
      await waitFor(() => {
        expect(mockFetchPrompt).toHaveBeenCalledWith('123')
      })
      expect(screen.queryByDisplayValue("Another account's prompt")).not.toBeInTheDocument()
    })

    it('should fetch prompt if passed prompt ID does not match route ID', async () => {
      const passedPrompt = { ...mockPrompt, id: 'different-id', name: 'wrong-prompt' }

      render(
        <MemoryRouter
          initialEntries={[{ pathname: '/app/prompts/123', state: withPageOwner({ prompt: passedPrompt }) }]}
        >
          <Routes>
            <Route path="/app/prompts/:id" element={<PromptDetail />} />
          </Routes>
        </MemoryRouter>
      )

      // Should fetch since IDs don't match
      await waitFor(() => {
        expect(mockFetchPrompt).toHaveBeenCalledWith('123')
      })
    })
  })

  describe('error to create transition', () => {
    it('should clear error state when navigating from failed load to /new', async () => {
      const user = userEvent.setup()
      mockFetchPrompt.mockRejectedValue(new Error('Network error'))

      // Use Link to navigate — useNavigate is mocked to a spy
      render(
        <MemoryRouter initialEntries={['/app/prompts/bad-id']}>
          <Routes>
            <Route path="/app/prompts/:id" element={
              <>
                <PromptDetail />
                <Link to="/app/prompts/new">New Prompt</Link>
              </>
            } />
          </Routes>
        </MemoryRouter>
      )

      // Wait for error state to appear
      await waitFor(() => {
        expect(screen.getByText('Network error')).toBeInTheDocument()
      })

      // Navigate to create mode
      await user.click(screen.getByText('New Prompt'))

      // Should show create form, not stale error
      await waitFor(() => {
        expect(screen.queryByText('Network error')).not.toBeInTheDocument()
        expect(screen.getByPlaceholderText('prompt-name')).toBeInTheDocument()
      })
    })
  })

  describe('edit to create transition', () => {
    it('should reset to create mode when navigating from existing prompt to /new', async () => {
      const user = userEvent.setup()

      // Use Link (not useNavigate) because useNavigate is mocked to a spy.
      // Link uses real React Router internals and triggers actual navigation.
      render(
        <MemoryRouter initialEntries={['/app/prompts/1']}>
          <Routes>
            <Route path="/app/prompts/:id" element={
              <>
                <PromptDetail />
                <Link to="/app/prompts/new">New Prompt</Link>
              </>
            } />
          </Routes>
        </MemoryRouter>
      )

      // Wait for existing prompt to load
      await waitFor(() => {
        expect(screen.getByDisplayValue('code-review')).toBeInTheDocument()
      })

      // Navigate to create mode
      await user.click(screen.getByText('New Prompt'))

      // Should show create mode — empty name, no stale data
      await waitFor(() => {
        expect(screen.getByPlaceholderText('prompt-name')).toHaveValue('')
      })

      // Should show Create button (not Save), confirming we're in create mode
      // Form is clean so Create button won't appear until dirty — just verify no Save button
      expect(screen.queryByText('Save')).not.toBeInTheDocument()
    })
  })

  describe('create to existing transition without fromCreate', () => {
    it('should load existing prompt when navigating from /new to /:id without fromCreate', async () => {
      const user = userEvent.setup()

      // Navigate from /new to an existing prompt (e.g., via browser back) without
      // the fromCreate flag — this is NOT a create-save transition, so state should reset.
      render(
        <MemoryRouter initialEntries={['/app/prompts/new']}>
          <Routes>
            <Route path="/app/prompts/:id" element={
              <>
                <PromptDetail />
                <Link to="/app/prompts/1">Existing Prompt</Link>
              </>
            } />
          </Routes>
        </MemoryRouter>
      )

      // Wait for create form
      await waitFor(() => {
        expect(screen.getByPlaceholderText('prompt-name')).toHaveValue('')
      })

      // Navigate to existing prompt (no fromCreate in location state)
      await user.click(screen.getByText('Existing Prompt'))

      // Should load the existing prompt's data
      await waitFor(() => {
        expect(screen.getByDisplayValue('code-review')).toBeInTheDocument()
      })
    })
  })

  // -------------------------------------------------------------------------
  // Availability gate: argument suggestion icons
  // -------------------------------------------------------------------------

  describe('AI argument suggestions availability gate', () => {
    it('hides argument suggestion icons when AI is not available', async () => {
      mockFetchPrompt.mockResolvedValue(mockPrompt)

      render(
        <MemoryRouter initialEntries={['/prompts/1']}>
          <Routes>
            <Route path="/prompts/:id" element={<PromptDetail />} />
          </Routes>
        </MemoryRouter>
      )

      // Wait for prompt to load
      await waitFor(() => {
        expect(screen.getByDisplayValue('code-review')).toBeInTheDocument()
      })

      // AI is mocked as unavailable — no argument suggest icons should appear
      expect(screen.queryByLabelText('Generate arguments from template')).not.toBeInTheDocument()
      expect(screen.queryByLabelText('Suggest name for argument 1')).not.toBeInTheDocument()
      expect(screen.queryByLabelText('Suggest description for argument 1')).not.toBeInTheDocument()
    })
  })
})
