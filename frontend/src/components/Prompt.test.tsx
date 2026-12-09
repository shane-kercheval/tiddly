/**
 * Tests for the unified Prompt component.
 *
 * Uses shared test factory for common content component behaviors,
 * plus Prompt-specific tests for unique functionality.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen, waitFor, fireEvent } from '@testing-library/react'
import { useLayoutEffect, useRef } from 'react'
import userEvent from '@testing-library/user-event'
import axios from 'axios'
import { renderWithRouter } from '../test-utils'
import { runAccountDeletedTeardown } from '../utils/accountDeletedTeardown'
import { replaceLocation } from '../utils/replaceLocation'
import { closePage, setPageOwnerForTests } from '../utils/pageSession'
import { Prompt } from './Prompt'
import { createContentComponentTests } from './__tests__/createContentComponentTests'
import type { Prompt as PromptType, TagCount } from '../types'

vi.mock('../utils/replaceLocation', () => ({ replaceLocation: vi.fn() }))

// Mock axios.isAxiosError
vi.mock('axios', async () => {
  const actual = await vi.importActual('axios')
  return {
    ...actual,
    default: {
      ...(actual as { default: typeof axios }).default,
      isAxiosError: vi.fn(),
    },
  }
})

let editorInstanceCounter = 0

// Mock CodeMirrorEditor - now the default editor
vi.mock('./CodeMirrorEditor', () => ({
  CodeMirrorEditor: ({ value, onChange, placeholder, disabled }: {
    value: string
    onChange: (value: string) => void
    placeholder?: string
    disabled?: boolean
  }) => {
    const instanceRef = useRef<number | null>(null)
    if (instanceRef.current === null) {
      editorInstanceCounter += 1
      instanceRef.current = editorInstanceCounter
    }
    return (
      <textarea
        data-testid="content-editor"
        data-editor-instance={instanceRef.current}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
      />
    )
  },
}))

// Mock content query hook (used by LinkedContentChips inline search)
vi.mock('../hooks/useContentQuery', () => ({
  useContentQuery: () => ({ data: null, isFetching: false }),
  contentKeys: { all: ['content'], lists: () => ['content', 'list'], view: () => ['content', 'list', 'active'], list: () => ['content', 'list', 'active'] },
}))

// Mock localStorage
const localStorageMock = (() => {
  let store: Record<string, string> = {}
  return {
    getItem: vi.fn((key: string) => store[key] || null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key]
    }),
    clear: vi.fn(() => {
      store = {}
    }),
  }
})()
Object.defineProperty(window, 'localStorage', { value: localStorageMock })

// Mock prompt data
const mockPrompt: PromptType = {
  id: 'prompt-1',
  name: 'test-prompt',
  title: 'Test Prompt',
  description: 'Test description',
  content: '# Hello World\n\nThis is a test prompt.',
  arguments: [],
  tags: ['test', 'example'],
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-02T00:00:00Z',
  last_used_at: '2024-01-02T00:00:00Z',
  deleted_at: null,
  archived_at: null,
  content_preview: null,
  is_public: false,
  public_token: null,
}

const mockDeletedPrompt: PromptType = {
  ...mockPrompt,
  deleted_at: '2024-01-03T00:00:00Z',
}

const mockArchivedPrompt: PromptType = {
  ...mockPrompt,
  archived_at: '2024-01-03T00:00:00Z',
}

const mockTagSuggestions: TagCount[] = [
  { name: 'test', content_count: 5, filter_count: 0 },
  { name: 'example', content_count: 3, filter_count: 0 },
  { name: 'javascript', content_count: 10, filter_count: 0 },
]

// Run shared content component tests
createContentComponentTests({
  componentName: 'Prompt',
  Component: Prompt,
  mockItem: mockPrompt,
  mockDeletedItem: mockDeletedPrompt,
  mockArchivedItem: mockArchivedPrompt,
  mockTagSuggestions,
  placeholders: {
    primaryField: 'prompt-name',
  },
  getPrimaryFieldValue: (prompt) => prompt.name,
  buildProps: ({ item, onSave, onClose, onArchive, onUnarchive, onDelete, viewState, isSaving }) => ({
    prompt: item,
    tagSuggestions: mockTagSuggestions,
    onSave,
    onClose,
    onArchive,
    onUnarchive,
    onDelete,
    viewState,
    isSaving,
  }),
  // Prompt derives dirty state from props, so we need to simulate parent update after save
  createUpdatedItem: (prompt, newName) => ({ ...prompt, name: newName }),
  // Prompt names must be lowercase-hyphen format (no spaces or uppercase)
  testUpdateValue: 'updated-value',
})

// Prompt-specific tests
  describe('Prompt component - specific behaviors', () => {
  const mockOnSave = vi.fn()
  const mockOnClose = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    localStorageMock.clear()
    setPageOwnerForTests('userA')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    editorInstanceCounter = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not ask before unload on a closed page, and still asks on an open one', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderWithRouter(
      <Prompt
        prompt={mockPrompt}
        tagSuggestions={mockTagSuggestions}
        onSave={mockOnSave}
        onClose={mockOnClose}
      />
    )
    await user.type(screen.getByTestId('content-editor'), 'edited')

    const dispatchUnload = (): boolean => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    expect(dispatchUnload()).toBe(false)
    act(() => closePage('signed-out'))
    expect(dispatchUnload()).toBe(true)
  })

  it("keeps a stored new-prompt draft and the edited prompt's draft when the same editor switches to New Prompt", async () => {
    const storedNewPromptDraft = JSON.stringify({
      data: {
        name: 'stored-new-prompt', title: '', description: '', content: 'Typed earlier', arguments: [], tags: [],
        relationships: [], archivedAt: '', archivePreset: 'none',
      },
      savedAt: Date.now() - 60_000,
    })
    localStorage.setItem('tiddly:u:userA:draft:prompt:new', storedNewPromptDraft)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const props = { tagSuggestions: mockTagSuggestions, onSave: mockOnSave, onClose: mockOnClose }
    const { rerender } = renderWithRouter(<Prompt prompt={mockPrompt} {...props} />)
    await user.type(screen.getByPlaceholderText('prompt-name'), '-edited')
    act(() => { vi.advanceTimersByTime(2100) })
    const promptDraft = localStorage.getItem('tiddly:u:userA:draft:prompt:prompt-1')
    expect(JSON.parse(promptDraft ?? 'null')?.data.name).toBe('test-prompt-edited')

    rerender(<Prompt prompt={undefined} {...props} />)

    expect(localStorage.getItem('tiddly:u:userA:draft:prompt:new')).toBe(storedNewPromptDraft)
    expect(localStorage.getItem('tiddly:u:userA:draft:prompt:prompt-1')).toBe(promptDraft)
    act(() => closePage('signed-out'))
    expect(localStorage.getItem('tiddly:u:userA:draft:prompt:new')).toBe(storedNewPromptDraft)
    expect(localStorage.getItem('tiddly:u:userA:draft:prompt:prompt-1')).toBe(promptDraft)
    await user.click(screen.getByRole('button', { name: 'Restore' }))
    expect(screen.getByPlaceholderText('prompt-name')).toHaveValue('stored-new-prompt')
  })

  it("does not store the edited prompt's text as the new-prompt draft when the page closes in the render that switches to New Prompt", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const props = { tagSuggestions: mockTagSuggestions, onSave: mockOnSave, onClose: mockOnClose }
    const { rerender } = renderWithRouter(<Prompt prompt={mockPrompt} {...props} />)
    await user.type(screen.getByPlaceholderText('prompt-name'), '-edited')
    const storedAtClose: { newPrompt?: string | null; prompt?: string | null } = {}
    // A later sibling's layout effect runs after the editor's, before the editor's passive reset of the form.
    function CloseInSwitchCommit(): null {
      useLayoutEffect(() => {
        closePage('signed-out')
        storedAtClose.newPrompt = localStorage.getItem('tiddly:u:userA:draft:prompt:new')
        storedAtClose.prompt = localStorage.getItem('tiddly:u:userA:draft:prompt:prompt-1')
      }, [])
      return null
    }

    rerender(<><Prompt prompt={undefined} {...props} /><CloseInSwitchCommit /></>)

    expect(storedAtClose.newPrompt).toBeNull()
    expect(JSON.parse(storedAtClose.prompt ?? 'null')?.data.name).toBe('test-prompt-edited')
    expect(localStorage.getItem('tiddly:u:userA:draft:prompt:new')).toBeNull()
    expect(JSON.parse(localStorage.getItem('tiddly:u:userA:draft:prompt:prompt-1') ?? 'null')?.data.name).toBe('test-prompt-edited')
  })

  it.each(['takeover', 'replacement failure'])('bypasses beforeunload only during confirmed deletion (%s)', async (outcome) => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderWithRouter(
      <Prompt
        prompt={mockPrompt}
        tagSuggestions={mockTagSuggestions}
        onSave={mockOnSave}
        onClose={mockOnClose}
      />
    )
    await user.type(screen.getByTestId('content-editor'), 'edited')

    const dispatchUnload = (): boolean => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    expect(dispatchUnload()).toBe(false)
    type User = { id: string } | null
    let identityChanged!: (resources: { user: User }) => void
    const clerk = {
      user: { id: 'userA' } as User,
      signOut: vi.fn().mockResolvedValue(undefined),
      addListener: (listener: typeof identityChanged) => {
        identityChanged = listener
        return () => {}
      },
    }
    const duringReplacement = vi.fn()
    vi.mocked(replaceLocation).mockImplementationOnce(() => {
      duringReplacement(dispatchUnload())
      if (outcome === 'replacement failure') throw new Error('Replacement blocked')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      runAccountDeletedTeardown({ targetUserId: 'userA', clerk })
      expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/account-deleted')
      expect(duringReplacement).toHaveBeenCalledExactlyOnceWith(true)
      if (outcome === 'takeover') {
        clerk.user = { id: 'userB' }
        identityChanged({ user: clerk.user })
      }
      expect(dispatchUnload()).toBe(false)
      expect(clerk.signOut).not.toHaveBeenCalled()
    } finally {
      window.dispatchEvent(new Event('pagehide'))
      warn.mockRestore()
    }
  })

  describe('name field', () => {
    it('should render prompt name', () => {
      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('test-prompt')).toBeInTheDocument()
    })

    it('should auto-lowercase name input', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderWithRouter(
        <Prompt
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      await user.type(screen.getByPlaceholderText('prompt-name'), 'MY-PROMPT')

      expect(screen.getByDisplayValue('my-prompt')).toBeInTheDocument()
    })

    it('should disable Create button when name format is invalid', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderWithRouter(
        <Prompt
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Enter invalid name (underscores not allowed, must use hyphens)
      await user.type(screen.getByPlaceholderText('prompt-name'), 'invalid_name')

      // Enter content
      const contentEditor = screen.getByTestId('content-editor')
      await user.clear(contentEditor)
      await user.type(contentEditor, 'Some content')

      // Create button should be disabled because name is invalid
      expect(screen.getByText('Create').closest('button')).toBeDisabled()
    })
  })

  describe('title field (optional)', () => {
    it('should render prompt title', () => {
      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('Test Prompt')).toBeInTheDocument()
    })

    it('should show title placeholder', () => {
      renderWithRouter(
        <Prompt
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByPlaceholderText('Display title (optional)')).toBeInTheDocument()
    })
  })

  describe('content field (required)', () => {
    it('should require content for new prompts', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderWithRouter(
        <Prompt
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Enter name but leave content empty
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-prompt')

      // Clear default content
      const contentEditor = screen.getByTestId('content-editor')
      await user.clear(contentEditor)

      // Create button should be disabled (content required)
      expect(screen.getByText('Create').closest('button')).toBeDisabled()
    })
  })

  describe('timestamps', () => {
    it('should not show timestamps for new prompt', () => {
      renderWithRouter(
        <Prompt
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.queryByText(/Created/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Updated/)).not.toBeInTheDocument()
    })

    it('should show timestamps for existing prompt', () => {
      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByText(/Created/)).toBeInTheDocument()
      expect(screen.getByText(/Updated/)).toBeInTheDocument()
    })
  })

  describe('arguments', () => {
    it('should render arguments builder', () => {
      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Arguments section should be present
      expect(screen.getByText('Arguments')).toBeInTheDocument()
    })

    it('should show existing arguments', () => {
      const promptWithArgs: PromptType = {
        ...mockPrompt,
        arguments: [
          { name: 'code_to_review', description: 'The code to review', required: true },
        ],
      }

      renderWithRouter(
        <Prompt
          prompt={promptWithArgs}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('code_to_review')).toBeInTheDocument()
    })
  })

  describe('tags', () => {
    it('should render prompt tags', () => {
      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByText('test')).toBeInTheDocument()
      expect(screen.getByText('example')).toBeInTheDocument()
    })

    it('should populate initial tags from props', () => {
      renderWithRouter(
        <Prompt
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          initialTags={['preset-tag']}
        />
      )

      expect(screen.getByText('preset-tag')).toBeInTheDocument()
    })
  })

  describe('save with only changed fields', () => {
    it('should call onSave with only changed fields for existing prompt', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnSave.mockResolvedValue(undefined)

      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      await user.clear(screen.getByDisplayValue('test-prompt'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'updated-prompt')

      await user.click(screen.getByText('Save'))

      await waitFor(() => {
        expect(mockOnSave).toHaveBeenCalledWith({
          name: 'updated-prompt',
          expected_updated_at: '2024-01-02T00:00:00Z',
        })
      })
    })
  })

  describe('fullWidth prop', () => {
    it('should apply max-w-4xl when fullWidth is false', () => {
      const { container } = renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          fullWidth={false}
        />
      )

      expect(container.querySelector('form')).toHaveClass('max-w-4xl')
    })

    it('should not apply max-w-4xl when fullWidth is true', () => {
      const { container } = renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          fullWidth={true}
        />
      )

      expect(container.querySelector('form')).not.toHaveClass('max-w-4xl')
    })
  })

  describe('prop sync on refresh', () => {
    it('should update internal state when prompt prop updated_at changes', () => {
      const { rerender } = renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('test-prompt')).toBeInTheDocument()

      const updatedPrompt: PromptType = {
        ...mockPrompt,
        name: 'refreshed-prompt',
        updated_at: '2024-01-05T00:00:00Z',
      }

      rerender(
        <Prompt
          prompt={updatedPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('refreshed-prompt')).toBeInTheDocument()
    })

    it('should not update internal state when prompt prop changes without updated_at change', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const { rerender } = renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      await user.clear(screen.getByDisplayValue('test-prompt'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-local-edit')

      const samePrompt: PromptType = {
        ...mockPrompt,
      }

      rerender(
        <Prompt
          prompt={samePrompt}
          tagSuggestions={[]}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('my-local-edit')).toBeInTheDocument()
    })

    it('should clear conflict state when prompt prop updated_at changes', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      vi.mocked(axios.isAxiosError).mockReturnValue(true)
      const error409 = new Error('Conflict') as Error & {
        response?: { status: number; data: { detail: { error: string; server_state: PromptType } } }
      }
      error409.response = {
        status: 409,
        data: {
          detail: {
            error: 'conflict',
            server_state: { ...mockPrompt, updated_at: '2024-01-03T00:00:00Z' },
          },
        },
      }
      mockOnSave.mockRejectedValue(error409)

      const { rerender } = renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      await user.clear(screen.getByDisplayValue('test-prompt'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-edit')
      await user.click(screen.getByText('Save'))

      await waitFor(() => {
        expect(screen.getByText('Save Conflict')).toBeInTheDocument()
      })

      const refreshedPrompt: PromptType = {
        ...mockPrompt,
        name: 'server-prompt',
        updated_at: '2024-01-05T00:00:00Z',
      }

      rerender(
        <Prompt
          prompt={refreshedPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.queryByText('Save Conflict')).not.toBeInTheDocument()
      expect(screen.getByDisplayValue('server-prompt')).toBeInTheDocument()
    })
  })

  describe('load server version', () => {
    it('should remount editor when Load Latest Version is clicked', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      vi.mocked(axios.isAxiosError).mockReturnValue(true)
      const error409 = new Error('Conflict') as Error & {
        response?: { status: number; data: { detail: { error: string; server_state: PromptType } } }
      }
      error409.response = {
        status: 409,
        data: {
          detail: {
            error: 'conflict',
            server_state: { ...mockPrompt, updated_at: '2024-01-03T00:00:00Z' },
          },
        },
      }
      mockOnSave.mockRejectedValue(error409)

      const refreshedPrompt: PromptType = {
        ...mockPrompt,
        content: 'Server content',
        updated_at: mockPrompt.updated_at,
      }
      const mockOnRefresh = vi.fn().mockResolvedValue(refreshedPrompt)

      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onRefresh={mockOnRefresh}
        />
      )

      const initialEditor = screen.getByTestId('content-editor')
      const initialInstance = initialEditor.getAttribute('data-editor-instance')

      await user.clear(screen.getByDisplayValue('test-prompt'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-edit')
      await user.click(screen.getByText('Save'))

      await waitFor(() => {
        expect(screen.getByText('Save Conflict')).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: 'Load Latest Version' }))

      await waitFor(() => {
        expect(screen.getByDisplayValue('Server content')).toBeInTheDocument()
      })

      const refreshedEditor = screen.getByTestId('content-editor')
      const refreshedInstance = refreshedEditor.getAttribute('data-editor-instance')
      expect(refreshedInstance).not.toBe(initialInstance)
    })
  })

  describe('editor focus on save', () => {
    it('should keep focus on editor after Cmd+S save', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnSave.mockResolvedValue(undefined)

      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      const editor = screen.getByTestId('content-editor')
      editor.focus()
      expect(document.activeElement).toBe(editor)

      await user.type(editor, 'x')

      fireEvent.keyDown(document, { key: 's', metaKey: true })

      await waitFor(() => {
        expect(mockOnSave).toHaveBeenCalled()
      })

      const editorAfterSave = screen.getByTestId('content-editor')
      expect(document.activeElement).toBe(editorAfterSave)
    })
  })

  describe('409 Conflict handling', () => {
    const create409Error = (): Error & { response?: { status: number; data: { detail: { error: string; server_state: PromptType } } } } => {
      const error = new Error('Conflict') as Error & { response?: { status: number; data: { detail: { error: string; server_state: PromptType } } } }
      error.response = {
        status: 409,
        data: {
          detail: {
            error: 'conflict',
            server_state: {
              ...mockPrompt,
              name: 'server-updated-prompt',
              updated_at: '2024-01-03T00:00:00Z',
            },
          },
        },
      }
      return error
    }

    beforeEach(() => {
      vi.mocked(axios.isAxiosError).mockReturnValue(true)
    })

    it('should show ConflictDialog when save returns 409', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnSave.mockRejectedValue(create409Error())

      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Make a change and save (prompts use name as primary field, must be lowercase-hyphen)
      await user.clear(screen.getByDisplayValue('test-prompt'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-new-prompt')
      await user.click(screen.getByText('Save'))

      // ConflictDialog should appear
      await waitFor(() => {
        expect(screen.getByText('Save Conflict')).toBeInTheDocument()
      })
      expect(screen.getByRole('button', { name: 'Load Latest Version' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save My Version' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Do Nothing' })).toBeInTheDocument()
    })

    it('should call onRefresh when Load Latest Version is clicked', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnSave.mockRejectedValue(create409Error())
      const mockOnRefresh = vi.fn().mockResolvedValue(mockPrompt)

      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onRefresh={mockOnRefresh}
        />
      )

      // Make a change and save to trigger conflict
      await user.clear(screen.getByDisplayValue('test-prompt'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-new-prompt')
      await user.click(screen.getByText('Save'))

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Load Latest Version' })).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: 'Load Latest Version' }))

      expect(mockOnRefresh).toHaveBeenCalledTimes(1)
    })

    it('should force save without expected_updated_at when Save My Version is clicked', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      // First call rejects with 409, second call succeeds
      mockOnSave.mockRejectedValueOnce(create409Error()).mockResolvedValueOnce(undefined)

      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Make a change and save to trigger conflict
      await user.clear(screen.getByDisplayValue('test-prompt'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-new-prompt')
      await user.click(screen.getByText('Save'))

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Save My Version' })).toBeInTheDocument()
      })

      // First click shows confirmation
      await user.click(screen.getByRole('button', { name: 'Save My Version' }))
      expect(screen.getByRole('button', { name: 'Confirm Overwrite?' })).toBeInTheDocument()

      // Second click confirms and saves
      await user.click(screen.getByRole('button', { name: 'Confirm Overwrite?' }))

      await waitFor(() => {
        expect(mockOnSave).toHaveBeenCalledTimes(2)
      })

      // Second call should NOT include expected_updated_at (force save)
      const secondCall = mockOnSave.mock.calls[1][0]
      expect(secondCall).not.toHaveProperty('expected_updated_at')
      expect(secondCall).toHaveProperty('name', 'my-new-prompt')
    })

    it('stores no draft when the page closes after Save My Version resolves and before the form renders clean', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      let resolveSave!: () => void
      const saved = new Promise<void>((resolve) => { resolveSave = resolve })
      mockOnSave.mockRejectedValueOnce(create409Error()).mockReturnValueOnce(saved)

      renderWithRouter(
        <Prompt prompt={mockPrompt} tagSuggestions={mockTagSuggestions} onSave={mockOnSave} onClose={mockOnClose} />
      )
      await user.clear(screen.getByDisplayValue('test-prompt'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-new-prompt')
      await user.click(screen.getByText('Save'))
      await user.click(await screen.findByRole('button', { name: 'Save My Version' }))
      await user.click(screen.getByRole('button', { name: 'Confirm Overwrite?' }))
      await waitFor(() => expect(mockOnSave).toHaveBeenCalledTimes(2))

      // Registered after the editor's await, so it runs after the save handler resumes and before React renders.
      let storedAtClose: string | null | undefined
      const closedAfterSave = saved.then(() => {
        closePage('signed-out')
        storedAtClose = localStorage.getItem('tiddly:u:userA:draft:prompt:prompt-1')
      })
      await act(async () => {
        resolveSave()
        await closedAfterSave
      })

      expect(storedAtClose).toBeNull()
    })

    it('should close ConflictDialog without action when Do Nothing is clicked', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnSave.mockRejectedValue(create409Error())

      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Make a change and save to trigger conflict
      await user.clear(screen.getByDisplayValue('test-prompt'))
      await user.type(screen.getByPlaceholderText('prompt-name'), 'my-new-prompt')
      await user.click(screen.getByText('Save'))

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Do Nothing' })).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: 'Do Nothing' }))

      // Dialog should close but changes should remain
      await waitFor(() => {
        expect(screen.queryByText('Save Conflict')).not.toBeInTheDocument()
      })

      // User's changes should still be in the form
      expect(screen.getByDisplayValue('my-new-prompt')).toBeInTheDocument()
    })
  })

  describe('Preview button', () => {
    const mockPromptWithArgs: PromptType = {
      ...mockPrompt,
      arguments: [{ name: 'topic', description: 'Topic to write about', required: true }],
    }

    // Tooltip gates rendering on `matchMedia('(hover: hover)')` — jsdom returns false by
    // default which would skip tooltip rendering entirely. Mock true so tooltip-content
    // assertions can run.
    let originalMatchMedia: typeof window.matchMedia
    beforeEach(() => {
      originalMatchMedia = window.matchMedia
      window.matchMedia = vi.fn((query: string) => ({
        matches: query === '(hover: hover)',
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
        onchange: null,
      })) as unknown as typeof window.matchMedia
    })

    afterEach(() => {
      window.matchMedia = originalMatchMedia
    })

    // The Preview button is wrapped in a Tooltip's <div> wrapper. Hover the wrapper to
    // trigger the tooltip — disabled buttons don't fire mouseenter reliably across browsers.
    const hoverPreviewWrapper = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
      const wrapper = screen.getByRole('button', { name: 'Preview' }).parentElement!
      await user.hover(wrapper)
    }

    it('should be visible and disabled in create mode (no arguments)', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      renderWithRouter(
        <Prompt
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      const previewButton = screen.getByRole('button', { name: 'Preview' })
      expect(previewButton).toBeInTheDocument()
      expect(previewButton).toBeDisabled()

      await hoverPreviewWrapper(user)
      expect(
        await screen.findByText('Add an argument and create the prompt to enable preview')
      ).toBeInTheDocument()
    })

    it('should be visible and disabled in create mode after adding an argument', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      renderWithRouter(
        <Prompt
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Add an argument via the ArgumentsBuilder
      await user.click(screen.getByRole('button', { name: 'Add argument' }))

      const previewButton = screen.getByRole('button', { name: 'Preview' })
      expect(previewButton).toBeDisabled()

      await hoverPreviewWrapper(user)
      expect(
        await screen.findByText('Create the prompt before previewing')
      ).toBeInTheDocument()
    })

    it('should be visible and disabled for saved prompt with no arguments', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      renderWithRouter(
        <Prompt
          prompt={mockPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      const previewButton = screen.getByRole('button', { name: 'Preview' })
      expect(previewButton).toBeInTheDocument()
      expect(previewButton).toBeDisabled()

      await hoverPreviewWrapper(user)
      expect(
        await screen.findByText(/Preview is only available for prompts with arguments/)
      ).toBeInTheDocument()
    })

    it('should be visible and enabled for saved prompt with arguments and no unsaved changes', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      renderWithRouter(
        <Prompt
          prompt={mockPromptWithArgs}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      const previewButton = screen.getByRole('button', { name: 'Preview' })
      expect(previewButton).toBeInTheDocument()
      expect(previewButton).toBeEnabled()

      // No tooltip should render in the enabled state
      await hoverPreviewWrapper(user)
      // Wait a tick to allow any pending tooltip render; none of the disabled-state
      // strings should appear.
      expect(screen.queryByText(/Save changes before previewing/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Preview is only available/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Create the prompt/)).not.toBeInTheDocument()
    })

    it('should be visible but disabled when prompt has arguments but is dirty', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      renderWithRouter(
        <Prompt
          prompt={mockPromptWithArgs}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Initially enabled (saved prompt with args, not dirty)
      expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled()

      // Edit the content to make the form dirty
      const contentEditor = screen.getByTestId('content-editor')
      await user.type(contentEditor, ' edited')

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled()
      })

      await hoverPreviewWrapper(user)
      expect(
        await screen.findByText('Save changes before previewing')
      ).toBeInTheDocument()
    })

    it('should not be visible for a deleted (read-only) prompt', () => {
      renderWithRouter(
        <Prompt
          prompt={mockDeletedPrompt}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          viewState="deleted"
        />
      )

      expect(screen.queryByRole('button', { name: 'Preview' })).not.toBeInTheDocument()
    })
  })
})
