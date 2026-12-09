import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DocsAIFeatures } from './DocsAIFeatures'

describe('DocsAIFeatures', () => {
  it('says where a personal key is stored and who can use it on a shared browser', () => {
    render(<MemoryRouter><DocsAIFeatures /></MemoryRouter>)

    const item = screen.getByText(/Your key is stored only in your browser's local storage/).closest('li')
    expect(item).toHaveTextContent(
      "Your key is stored only in your browser's local storage and is never saved on our servers. "
      + 'It stays in this browser after you sign out, and only your account can use it here. '
      + 'Remove it before you leave a shared computer.',
    )
  })
})
