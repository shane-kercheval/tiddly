/**
 * The first save of a new note or prompt keeps the real CodeMirror editor: the
 * same view, its cursor, and its undo history. Note.test.tsx and
 * Prompt.test.tsx replace the editor with a textarea, so they cannot check this.
 */
import { describe, it, expect, vi } from 'vitest'
import { act } from '@testing-library/react'
import type { ReactNode } from 'react'
import { EditorView } from '@codemirror/view'
import { undo, undoDepth } from '@codemirror/commands'
import { renderWithRouter } from '../test-utils'
import { Note } from './Note'
import { Prompt } from './Prompt'
import type { Note as NoteType, Prompt as PromptType } from '../types'

vi.mock('../hooks/useContentQuery', () => ({
  useContentQuery: () => ({ data: null, isFetching: false }),
  contentKeys: { all: ['content'], lists: () => ['content', 'list'], view: () => ['content', 'list', 'active'], list: () => ['content', 'list', 'active'] },
}))

const TYPED = 'first line\nsecond line'
const CURSOR = 5

const createdNote: NoteType = {
  id: 'created-note',
  title: '',
  description: '',
  content: TYPED,
  tags: [],
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
  last_used_at: '2024-01-01T00:00:00Z',
  deleted_at: null,
  archived_at: null,
  content_preview: null,
  is_public: false,
  public_token: null,
}

const createdPrompt: PromptType = {
  id: 'created-prompt',
  name: '',
  title: '',
  description: '',
  content: TYPED,
  arguments: [],
  tags: [],
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
  last_used_at: '2024-01-01T00:00:00Z',
  deleted_at: null,
  archived_at: null,
  content_preview: null,
  is_public: false,
  public_token: null,
}

function editorView(container: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(container.querySelector('.cm-content') as HTMLElement)
  expect(view).not.toBeNull()
  return view!
}

/** Types into a new item's editor, renders the saved item, and checks the editor afterward. */
function expectFirstSaveKeepsEditor(renderNew: () => ReactNode, renderSaved: () => ReactNode): void {
  const { container, rerender } = renderWithRouter(renderNew())
  const view = editorView(container)
  // A new prompt starts with template text, so replace the whole document.
  const initial = view.state.doc.toString()
  act(() => { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: TYPED } }) })
  act(() => { view.dispatch({ selection: { anchor: CURSOR } }) })
  const depth = undoDepth(view.state)
  expect(depth).toBeGreaterThan(0)

  rerender(renderSaved())

  const after = editorView(container)
  expect(after).toBe(view)
  expect(after.state.doc.toString()).toBe(TYPED)
  expect(after.state.selection.main.head).toBe(CURSOR)
  expect(undoDepth(after.state)).toBe(depth)
  act(() => { undo(after) })
  expect(after.state.doc.toString()).toBe(initial)
}

describe('the first save of a new item keeps the editor', () => {
  const callbacks = { tagSuggestions: [], onSave: vi.fn(), onClose: vi.fn() }

  it('keeps the note editor, its cursor, and its undo history when the note gets its ID', () => {
    expectFirstSaveKeepsEditor(
      () => <Note note={undefined} {...callbacks} />,
      () => <Note note={createdNote} fromCreate {...callbacks} />,
    )
  })

  it('keeps the prompt editor, its cursor, and its undo history when the prompt gets its ID', () => {
    expectFirstSaveKeepsEditor(
      () => <Prompt prompt={undefined} {...callbacks} />,
      () => <Prompt prompt={createdPrompt} fromCreate {...callbacks} />,
    )
  })
})
