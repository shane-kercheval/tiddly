import { describe, expect, it } from 'vitest'
import { SUPPORT_EMAIL } from '../constants/support'

describe('content support links', () => {
  it('uses the support address for every email address and mailto link in prose and data', () => {
    const files = import.meta.glob<string>('./**/*.{md,json}', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    expect(Object.keys(files)).toContain('./prose/privacy.md')
    const invalidFiles = Object.entries(files)
      .filter(([, content]) => {
        const linkAddresses = Array.from(content.matchAll(/mailto:([^\s?)"'<>`]*)/gi), (match) => match[1])
        const emailAddresses = content.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? []
        return [...linkAddresses, ...emailAddresses].some((address) => address !== SUPPORT_EMAIL)
      })
      .map(([path]) => path)
    expect(invalidFiles).toEqual([])
  })
})
