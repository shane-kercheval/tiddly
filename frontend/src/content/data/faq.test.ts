import { describe, it, expect } from 'vitest'
import { validateFaq, FAQ_SECTIONS } from './faq'

describe('validateFaq', () => {
  it('accepts the real faq.json (loaded at module import)', () => {
    expect(FAQ_SECTIONS.length).toBeGreaterThan(0)
    for (const section of FAQ_SECTIONS) {
      expect(section.items.length).toBeGreaterThan(0)
    }
  })

  it('rejects a non-array root', () => {
    expect(() => validateFaq({ section: 'x' })).toThrow(/must be an array/)
  })

  it('rejects a section with no title', () => {
    expect(() => validateFaq([{ items: [{ question: 'q', answer: 'a' }] }])).toThrow(/section title/)
  })

  it('rejects a section with no items', () => {
    expect(() => validateFaq([{ section: 'X', items: [] }])).toThrow(/no items/)
  })

  it('rejects an item missing a question or answer', () => {
    expect(() => validateFaq([{ section: 'X', items: [{ answer: 'a' }] }])).toThrow(/missing a question/)
    expect(() => validateFaq([{ section: 'X', items: [{ question: 'q' }] }])).toThrow(/missing an answer/)
  })

  it('preserves a valid platforms array', () => {
    const sections = [{ section: 'X', items: [{ question: 'q', answer: 'a', platforms: ['web', 'ios'] }] }]
    expect(validateFaq(sections)).toEqual(sections)
  })

  it.each([['web'], [null], [[]], [['android']], [['web', 'android']], [['web', 'web']]])('rejects invalid platforms %j', (platforms) => {
    const sections = [{ section: 'X', items: [{ question: 'q', answer: 'a', platforms }] }]
    expect(() => validateFaq(sections)).toThrow(/platforms/)
  })

  it('allows platforms to be absent beside a tagged item', () => {
    const sections = [{ section: 'X', items: [
      { question: 'q1', answer: 'a1' },
      { question: 'q2', answer: 'a2', platforms: ['ios'] },
    ] }]
    expect(validateFaq(sections)).toEqual(sections)
    expect(validateFaq(sections)[0].items[0]).not.toHaveProperty('platforms')
  })
})

describe('FAQ platform applicability', () => {
  it('retains an account deletion question when filtering for iOS', () => {
    const iosItems = FAQ_SECTIONS.flatMap((section) => section.items)
      .filter((item) => item.platforms === undefined || item.platforms.includes('ios'))
    expect(iosItems.map((item) => item.question)).toContain('How do I delete my account from the iOS app?')
  })

  it('tags every AI Features item for the web only', () => {
    const aiSection = FAQ_SECTIONS.find((section) => section.section === 'AI Features')
    expect(aiSection?.items.length).toBeGreaterThan(0)
    for (const item of aiSection!.items) {
      expect(item.platforms, item.question).toEqual(['web'])
    }
  })

  // The iOS app's App Review notes say the app has no AI feature, so it must not show the MCP setup questions.
  it.each([
    'What is MCP integration?',
    'Can I connect Claude or ChatGPT to Tiddly?',
    'Which MCP clients are supported?',
    'Why are there two MCP servers?',
    'What can AI agents do with my content?',
    'What are Skills?',
    'Do I need separate tokens for each MCP server?',
  ])('tags "%s" for the web only', (question) => {
    const item = FAQ_SECTIONS.flatMap((section) => section.items).find((i) => i.question === question)
    expect(item, question).toBeDefined()
    expect(item!.platforms).toEqual(['web'])
  })
})
