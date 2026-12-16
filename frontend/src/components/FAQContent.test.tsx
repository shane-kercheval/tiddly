import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { SUPPORT_EMAIL } from '../constants/support'
import { FAQContent } from './FAQContent'

describe('FAQContent', () => {
  it('renders the Support section with a link to the support address', () => {
    render(
      <MemoryRouter>
        <FAQContent />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: 'Support', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'How do I contact support or report a problem?' }))
      .toBeInTheDocument()
    expect(screen.getByRole('link', { name: SUPPORT_EMAIL }))
      .toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`)
  })
})
