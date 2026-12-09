/**
 * Tests for the unified Bookmark component.
 *
 * Uses shared test factory for common content component behaviors,
 * plus Bookmark-specific tests for unique functionality.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen, waitFor, fireEvent } from '@testing-library/react'
import { useRef } from 'react'
import userEvent from '@testing-library/user-event'
import axios from 'axios'
import { renderWithRouter } from '../test-utils'
import { runAccountDeletedTeardown } from '../utils/accountDeletedTeardown'
import { replaceLocation } from '../utils/replaceLocation'
import { closePage, setPageOwnerForTests } from '../utils/pageSession'
import { Bookmark } from './Bookmark'
import { createContentComponentTests } from './__tests__/createContentComponentTests'
import type { Bookmark as BookmarkType, TagCount } from '../types'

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

// Mock MilkdownEditor - simulates the editor with a simple textarea
vi.mock('./MilkdownEditor', () => ({
  MilkdownEditor: ({ value, onChange, placeholder, disabled }: {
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

// Mock CodeMirrorEditor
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
        data-testid="content-editor-text"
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

// Mock bookmark data
const mockBookmark: BookmarkType = {
  id: 'bookmark-1',
  url: 'https://example.com',
  title: 'Test Bookmark',
  description: 'Test description',
  summary: null,
  content: '# Hello World\n\nThis is a test bookmark.',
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

const mockDeletedBookmark: BookmarkType = {
  ...mockBookmark,
  deleted_at: '2024-01-03T00:00:00Z',
}

const mockArchivedBookmark: BookmarkType = {
  ...mockBookmark,
  archived_at: '2024-01-03T00:00:00Z',
}

const mockTagSuggestions: TagCount[] = [
  { name: 'test', content_count: 5, filter_count: 0 },
  { name: 'example', content_count: 3, filter_count: 0 },
  { name: 'javascript', content_count: 10, filter_count: 0 },
]

// Run shared content component tests
createContentComponentTests({
  componentName: 'Bookmark',
  Component: Bookmark,
  mockItem: mockBookmark,
  mockDeletedItem: mockDeletedBookmark,
  mockArchivedItem: mockArchivedBookmark,
  mockTagSuggestions,
  placeholders: {
    primaryField: 'Page title',
  },
  getPrimaryFieldValue: (bookmark) => bookmark.title ?? '',
  buildProps: ({ item, onSave, onClose, onArchive, onUnarchive, onDelete, viewState, isSaving }) => ({
    bookmark: item,
    tagSuggestions: mockTagSuggestions,
    onSave,
    onClose,
    onArchive,
    onUnarchive,
    onDelete,
    viewState,
    isSaving,
  }),
})

// Bookmark-specific tests
  describe('Bookmark component - specific behaviors', () => {
  const mockOnSave = vi.fn()
  const mockOnClose = vi.fn()
  const mockOnFetchMetadata = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    localStorageMock.clear()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    editorInstanceCounter = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not ask before unload on a closed page, and still asks on an open one', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderWithRouter(
      <Bookmark
        bookmark={mockBookmark}
        tagSuggestions={mockTagSuggestions}
        onSave={mockOnSave}
        onClose={mockOnClose}
      />
    )
    await user.type(screen.getByPlaceholderText('https://example.com'), 'edited')

    const dispatchUnload = (): boolean => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    expect(dispatchUnload()).toBe(false)
    act(() => closePage('signed-out'))
    expect(dispatchUnload()).toBe(true)
  })

  it.each(['takeover', 'replacement failure'])('bypasses beforeunload only during confirmed deletion (%s)', async (outcome) => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderWithRouter(
      <Bookmark
        bookmark={mockBookmark}
        tagSuggestions={mockTagSuggestions}
        onSave={mockOnSave}
        onClose={mockOnClose}
      />
    )
    await user.type(screen.getByPlaceholderText('https://example.com'), 'edited')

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

  describe('URL field', () => {
    it('should render bookmark URL', () => {
      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('https://example.com')).toBeInTheDocument()
    })

    it('should show URL placeholder for new bookmark', () => {
      renderWithRouter(
        <Bookmark
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByPlaceholderText('https://example.com')).toBeInTheDocument()
    })

    it('should detect URL change as dirty', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      await user.clear(screen.getByDisplayValue('https://example.com'))
      await user.type(screen.getByPlaceholderText('https://example.com'), 'https://new-url.com')

      expect(screen.getByText('Save').closest('button')).not.toBeDisabled()
    })

    it('should enable Create button when URL is entered for new bookmark', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderWithRouter(
        <Bookmark
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Initially disabled
      expect(screen.getByText('Create').closest('button')).toBeDisabled()

      // Enter URL
      await user.type(screen.getByPlaceholderText('https://example.com'), 'https://test.com')

      // Now enabled
      expect(screen.getByText('Create').closest('button')).not.toBeDisabled()
    })
  })

  describe('timestamps', () => {
    it('should not show timestamps for new bookmark', () => {
      renderWithRouter(
        <Bookmark
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.queryByText(/Created/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Updated/)).not.toBeInTheDocument()
    })

    it('should show timestamps for existing bookmark', () => {
      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByText(/Created/)).toBeInTheDocument()
      expect(screen.getByText(/Updated/)).toBeInTheDocument()
    })

  })

  describe('description field', () => {
    it('should render bookmark description', () => {
      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByText('Test description')).toBeInTheDocument()
    })
  })

  describe('tags', () => {
    it('should render bookmark tags', () => {
      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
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
        <Bookmark
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          initialTags={['preset-tag']}
        />
      )

      expect(screen.getByText('preset-tag')).toBeInTheDocument()
    })

    it('should populate initial URL from props', () => {
      renderWithRouter(
        <Bookmark
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          initialUrl="https://initial-url.com"
        />
      )

      expect(screen.getByDisplayValue('https://initial-url.com')).toBeInTheDocument()
    })
  })

  describe('save with only changed fields', () => {
    it('should call onSave with only changed fields for existing bookmark', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnSave.mockResolvedValue(undefined)

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      await user.clear(screen.getByDisplayValue('Test Bookmark'))
      await user.type(screen.getByPlaceholderText('Page title'), 'Updated Title')

      await user.click(screen.getByText('Save'))

      await waitFor(() => {
        expect(mockOnSave).toHaveBeenCalledWith({
          title: 'Updated Title',
          expected_updated_at: '2024-01-02T00:00:00Z',
        })
      })
    })
  })

  describe('fetch metadata', () => {
    it('should show fetch metadata button when onFetchMetadata is provided', () => {
      renderWithRouter(
        <Bookmark
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onFetchMetadata={mockOnFetchMetadata}
        />
      )

      // The fetch metadata button should be visible
      expect(screen.getByLabelText(/retrieve info/i)).toBeInTheDocument()
    })

    it('test__manual_fetch__error_response_preserves_existing_fields', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnFetchMetadata.mockResolvedValue({
        title: null,
        description: null,
        content: null,
        error: 'Connection timed out',
      })

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onFetchMetadata={mockOnFetchMetadata}
        />
      )

      // Verify existing values are rendered
      expect(screen.getByDisplayValue('Test Bookmark')).toBeInTheDocument()
      expect(screen.getByDisplayValue('Test description')).toBeInTheDocument()
      // Expand content section to verify content
      await user.click(screen.getByRole('button', { name: /page content/i }))
      expect(screen.getByTestId('content-editor-text')).toHaveValue(mockBookmark.content)

      // Click fetch metadata button
      const fetchButton = screen.getByLabelText(/retrieve info/i)
      await user.click(fetchButton)

      // Wait for the fetch to complete (warning icon appears)
      await waitFor(() => {
        expect(mockOnFetchMetadata).toHaveBeenCalled()
      })

      // Existing values should be preserved despite error response
      expect(screen.getByDisplayValue('Test Bookmark')).toBeInTheDocument()
      expect(screen.getByDisplayValue('Test description')).toBeInTheDocument()
      expect(screen.getByTestId('content-editor-text')).toHaveValue(mockBookmark.content)
    })

    it('test__manual_fetch__successful_response_overwrites_fields', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnFetchMetadata.mockResolvedValue({
        title: 'Fetched Title',
        description: 'Fetched description',
        content: '# Fetched content',
        error: null,
      })

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onFetchMetadata={mockOnFetchMetadata}
        />
      )

      // Click fetch metadata button
      const fetchButton = screen.getByLabelText(/retrieve info/i)
      await user.click(fetchButton)

      await waitFor(() => {
        expect(screen.getByDisplayValue('Fetched Title')).toBeInTheDocument()
      })
      expect(screen.getByDisplayValue('Fetched description')).toBeInTheDocument()
      // Expand content section to verify fetched content
      await user.click(screen.getByRole('button', { name: /page content/i }))
      expect(screen.getByTestId('content-editor-text')).toHaveValue('# Fetched content')
    })

    it('test__manual_fetch__content_exceeding_limit_is_truncated', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      // Create content that exceeds max_bookmark_content_length (512000)
      const oversizedContent = 'x'.repeat(512000 + 100)
      mockOnFetchMetadata.mockResolvedValue({
        title: 'Title',
        description: 'Desc',
        content: oversizedContent,
        error: null,
      })

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onFetchMetadata={mockOnFetchMetadata}
        />
      )

      const fetchButton = screen.getByLabelText(/retrieve info/i)
      await user.click(fetchButton)

      await waitFor(() => {
        expect(mockOnFetchMetadata).toHaveBeenCalled()
      })

      // Expand content section to verify truncated content
      await user.click(screen.getByRole('button', { name: /page content/i }))
      const editor = screen.getByTestId('content-editor-text')
      expect(editor).toHaveValue('x'.repeat(512000))
    })

    it('test__manual_fetch__title_exceeding_limit_is_not_truncated', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const oversizedTitle = 'T'.repeat(500 + 100)
      mockOnFetchMetadata.mockResolvedValue({
        title: oversizedTitle,
        description: 'Desc',
        content: 'Content',
        error: null,
      })

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onFetchMetadata={mockOnFetchMetadata}
        />
      )

      const fetchButton = screen.getByLabelText(/retrieve info/i)
      await user.click(fetchButton)

      await waitFor(() => {
        expect(mockOnFetchMetadata).toHaveBeenCalled()
      })

      const titleInput = screen.getByDisplayValue(oversizedTitle)
      expect(titleInput).toBeInTheDocument()
    })

    it('test__manual_fetch__description_exceeding_limit_is_not_truncated', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const oversizedDescription = 'D'.repeat(1000 + 100)
      mockOnFetchMetadata.mockResolvedValue({
        title: 'Title',
        description: oversizedDescription,
        content: 'Content',
        error: null,
      })

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onFetchMetadata={mockOnFetchMetadata}
        />
      )

      const fetchButton = screen.getByLabelText(/retrieve info/i)
      await user.click(fetchButton)

      await waitFor(() => {
        expect(mockOnFetchMetadata).toHaveBeenCalled()
      })

      const descriptionInput = screen.getByDisplayValue(oversizedDescription)
      expect(descriptionInput).toBeInTheDocument()
    })
  })

  describe('archive scheduling', () => {
    it('should show archive schedule section for existing bookmarks', () => {
      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Archive schedule section should be present
      expect(screen.getByText(/auto-archive/i)).toBeInTheDocument()
    })
  })

  describe('fullWidth prop', () => {
    it('should apply max-w-4xl when fullWidth is false', () => {
      const { container } = renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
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
        <Bookmark
          bookmark={mockBookmark}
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
    it('should update internal state when bookmark prop updated_at changes', () => {
      const { rerender } = renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('Test Bookmark')).toBeInTheDocument()

      const updatedBookmark: BookmarkType = {
        ...mockBookmark,
        title: 'Refreshed Title',
        updated_at: '2024-01-05T00:00:00Z',
      }

      rerender(
        <Bookmark
          bookmark={updatedBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('Refreshed Title')).toBeInTheDocument()
    })

    it('should not update internal state when bookmark prop changes without updated_at change', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const { rerender } = renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      await user.clear(screen.getByDisplayValue('Test Bookmark'))
      await user.type(screen.getByPlaceholderText('Page title'), 'My Local Edit')

      const sameBookmark: BookmarkType = {
        ...mockBookmark,
      }

      rerender(
        <Bookmark
          bookmark={sameBookmark}
          tagSuggestions={[]}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.getByDisplayValue('My Local Edit')).toBeInTheDocument()
    })

    it('should clear conflict state when bookmark prop updated_at changes', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      vi.mocked(axios.isAxiosError).mockReturnValue(true)
      const error409 = new Error('Conflict') as Error & {
        response?: { status: number; data: { detail: { error: string; server_state: BookmarkType } } }
      }
      error409.response = {
        status: 409,
        data: {
          detail: {
            error: 'conflict',
            server_state: { ...mockBookmark, updated_at: '2024-01-03T00:00:00Z' },
          },
        },
      }
      mockOnSave.mockRejectedValue(error409)

      const { rerender } = renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      await user.clear(screen.getByDisplayValue('Test Bookmark'))
      await user.type(screen.getByPlaceholderText('Page title'), 'My Edit')
      await user.click(screen.getByText('Save'))

      await waitFor(() => {
        expect(screen.getByText('Save Conflict')).toBeInTheDocument()
      })

      const refreshedBookmark: BookmarkType = {
        ...mockBookmark,
        title: 'Server Title',
        updated_at: '2024-01-05T00:00:00Z',
      }

      rerender(
        <Bookmark
          bookmark={refreshedBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      expect(screen.queryByText('Save Conflict')).not.toBeInTheDocument()
      expect(screen.getByDisplayValue('Server Title')).toBeInTheDocument()
    })
  })

  describe('load server version', () => {
    it('should remount editor when Load Latest Version is clicked', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      vi.mocked(axios.isAxiosError).mockReturnValue(true)
      const error409 = new Error('Conflict') as Error & {
        response?: { status: number; data: { detail: { error: string; server_state: BookmarkType } } }
      }
      error409.response = {
        status: 409,
        data: {
          detail: {
            error: 'conflict',
            server_state: { ...mockBookmark, updated_at: '2024-01-03T00:00:00Z' },
          },
        },
      }
      mockOnSave.mockRejectedValue(error409)

      const refreshedBookmark: BookmarkType = {
        ...mockBookmark,
        content: 'Server content',
        updated_at: mockBookmark.updated_at,
      }
      const mockOnRefresh = vi.fn().mockResolvedValue(refreshedBookmark)

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onRefresh={mockOnRefresh}
        />
      )

      // Expand content section to access editor
      await user.click(screen.getByRole('button', { name: /page content/i }))
      const initialEditor = screen.getByTestId('content-editor-text')
      const initialInstance = initialEditor.getAttribute('data-editor-instance')

      await user.clear(screen.getByDisplayValue('Test Bookmark'))
      await user.type(screen.getByPlaceholderText('Page title'), 'My Edit')
      await user.click(screen.getByText('Save'))

      await waitFor(() => {
        expect(screen.getByText('Save Conflict')).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: 'Load Latest Version' }))

      await waitFor(() => {
        expect(screen.getByDisplayValue('Server content')).toBeInTheDocument()
      })

      const refreshedEditor = screen.getByTestId('content-editor-text')
      const refreshedInstance = refreshedEditor.getAttribute('data-editor-instance')
      expect(refreshedInstance).not.toBe(initialInstance)
    })
  })

  describe('editor focus on save', () => {
    it('should keep focus on editor after Cmd+S save', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnSave.mockResolvedValue(undefined)

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Expand content section to access editor
      await user.click(screen.getByRole('button', { name: /page content/i }))
      const editor = screen.getByTestId('content-editor-text')
      editor.focus()
      expect(document.activeElement).toBe(editor)

      await user.type(editor, 'x')

      fireEvent.keyDown(document, { key: 's', metaKey: true })

      await waitFor(() => {
        expect(mockOnSave).toHaveBeenCalled()
      })

      const editorAfterSave = screen.getByTestId('content-editor-text')
      expect(document.activeElement).toBe(editorAfterSave)
    })
  })

  describe('409 Conflict handling', () => {
    const create409Error = (): Error & { response?: { status: number; data: { detail: { error: string; server_state: BookmarkType } } } } => {
      const error = new Error('Conflict') as Error & { response?: { status: number; data: { detail: { error: string; server_state: BookmarkType } } } }
      error.response = {
        status: 409,
        data: {
          detail: {
            error: 'conflict',
            server_state: {
              ...mockBookmark,
              title: 'Server Updated Title',
              updated_at: '2024-01-03T00:00:00Z',
            },
          },
        },
      }
      return error
    }

    beforeEach(() => {
      vi.mocked(axios.isAxiosError).mockReturnValue(true)
      setPageOwnerForTests('userA')
    })

    it('should show ConflictDialog when save returns 409', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      mockOnSave.mockRejectedValue(create409Error())

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Make a change and save
      await user.clear(screen.getByDisplayValue('Test Bookmark'))
      await user.type(screen.getByPlaceholderText('Page title'), 'My New Title')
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
      const mockOnRefresh = vi.fn().mockResolvedValue(mockBookmark)

      renderWithRouter(
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
          onRefresh={mockOnRefresh}
        />
      )

      // Make a change and save to trigger conflict
      await user.clear(screen.getByDisplayValue('Test Bookmark'))
      await user.type(screen.getByPlaceholderText('Page title'), 'My New Title')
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
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Make a change and save to trigger conflict
      await user.clear(screen.getByDisplayValue('Test Bookmark'))
      await user.type(screen.getByPlaceholderText('Page title'), 'My New Title')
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
      expect(secondCall).toHaveProperty('title', 'My New Title')
    })

    it('stores no draft when the page closes after Save My Version resolves and before the form renders clean', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      let resolveSave!: () => void
      const saved = new Promise<void>((resolve) => { resolveSave = resolve })
      mockOnSave.mockRejectedValueOnce(create409Error()).mockReturnValueOnce(saved)

      renderWithRouter(
        <Bookmark bookmark={mockBookmark} tagSuggestions={mockTagSuggestions} onSave={mockOnSave} onClose={mockOnClose} />
      )
      await user.clear(screen.getByDisplayValue('Test Bookmark'))
      await user.type(screen.getByPlaceholderText('Page title'), 'My New Title')
      await user.click(screen.getByText('Save'))
      await user.click(await screen.findByRole('button', { name: 'Save My Version' }))
      await user.click(screen.getByRole('button', { name: 'Confirm Overwrite?' }))
      await waitFor(() => expect(mockOnSave).toHaveBeenCalledTimes(2))

      // Registered after the editor's await, so it runs after the save handler resumes and before React renders.
      let storedAtClose: string | null | undefined
      const closedAfterSave = saved.then(() => {
        closePage('signed-out')
        storedAtClose = localStorage.getItem('tiddly:u:userA:draft:bookmark:bookmark-1')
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
        <Bookmark
          bookmark={mockBookmark}
          tagSuggestions={mockTagSuggestions}
          onSave={mockOnSave}
          onClose={mockOnClose}
        />
      )

      // Make a change and save to trigger conflict
      await user.clear(screen.getByDisplayValue('Test Bookmark'))
      await user.type(screen.getByPlaceholderText('Page title'), 'My New Title')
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
      expect(screen.getByDisplayValue('My New Title')).toBeInTheDocument()
    })
  })
})
