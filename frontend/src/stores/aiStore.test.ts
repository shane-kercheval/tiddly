/**
 * Tests for useAIStore — per-use-case API key and model configuration.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readStoredAIConfig, useAIStore } from './aiStore'
import { setPageOwnerForTests } from '../utils/pageSession'
import { aiConfigRows, storedAIConfig } from '../test/aiConfigStorage'

function defaultConfigs(): Record<string, { apiKey: string | null; model: string | null }> {
  return {
    suggestions: { apiKey: null, model: null },
    transform: { apiKey: null, model: null },
    auto_complete: { apiKey: null, model: null },
    chat: { apiKey: null, model: null },
  }
}

describe('useAIStore', () => {
  beforeEach(() => {
    useAIStore.setState({ useCaseConfigs: defaultConfigs() as ReturnType<typeof useAIStore.getState>['useCaseConfigs'] })
  })

  describe('initial state', () => {
    it('all use cases have null apiKey and null model', () => {
      const { useCaseConfigs } = useAIStore.getState()
      for (const config of Object.values(useCaseConfigs)) {
        expect(config.apiKey).toBeNull()
        expect(config.model).toBeNull()
      }
    })
  })

  describe('setApiKey', () => {
    it('sets the API key for a specific use case', () => {
      useAIStore.getState().setApiKey('suggestions', 'sk-test-123')
      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('sk-test-123')
    })

    it('does not affect other use cases', () => {
      useAIStore.getState().setApiKey('suggestions', 'sk-test-123')
      expect(useAIStore.getState().useCaseConfigs.transform.apiKey).toBeNull()
      expect(useAIStore.getState().useCaseConfigs.chat.apiKey).toBeNull()
    })

    it('preserves existing model override when setting key', () => {
      useAIStore.getState().setModel('suggestions', 'anthropic/claude-sonnet-4-6')
      useAIStore.getState().setApiKey('suggestions', 'sk-test')
      const config = useAIStore.getState().useCaseConfigs.suggestions
      expect(config.apiKey).toBe('sk-test')
      expect(config.model).toBe('anthropic/claude-sonnet-4-6')
    })
  })

  describe('clearApiKey', () => {
    it('clears key and model for a specific use case', () => {
      useAIStore.getState().setApiKey('suggestions', 'sk-test')
      useAIStore.getState().setModel('suggestions', 'anthropic/claude-sonnet-4-6')
      useAIStore.getState().clearApiKey('suggestions')

      const config = useAIStore.getState().useCaseConfigs.suggestions
      expect(config.apiKey).toBeNull()
      expect(config.model).toBeNull()
    })

    it('does not affect other use cases', () => {
      useAIStore.getState().setApiKey('suggestions', 'sk-test-1')
      useAIStore.getState().setApiKey('chat', 'sk-test-2')
      useAIStore.getState().clearApiKey('suggestions')

      expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
      expect(useAIStore.getState().useCaseConfigs.chat.apiKey).toBe('sk-test-2')
    })
  })

  describe('clearAllKeys', () => {
    it('resets all use cases to defaults', () => {
      useAIStore.getState().setApiKey('suggestions', 'sk-1')
      useAIStore.getState().setApiKey('chat', 'sk-2')
      useAIStore.getState().setModel('suggestions', 'anthropic/claude-sonnet-4-6')
      useAIStore.getState().clearAllKeys()

      const { useCaseConfigs } = useAIStore.getState()
      for (const config of Object.values(useCaseConfigs)) {
        expect(config.apiKey).toBeNull()
        expect(config.model).toBeNull()
      }
    })
  })

  describe('setModel', () => {
    it('sets model override for a specific use case', () => {
      useAIStore.getState().setModel('suggestions', 'openai/gpt-4o')
      expect(useAIStore.getState().useCaseConfigs.suggestions.model).toBe('openai/gpt-4o')
    })

    it('does not affect other use cases', () => {
      useAIStore.getState().setModel('suggestions', 'openai/gpt-4o')
      expect(useAIStore.getState().useCaseConfigs.transform.model).toBeNull()
    })
  })

  describe('clearModel', () => {
    it('reverts to platform default for a specific use case', () => {
      useAIStore.getState().setModel('suggestions', 'openai/gpt-4o')
      useAIStore.getState().clearModel('suggestions')
      expect(useAIStore.getState().useCaseConfigs.suggestions.model).toBeNull()
    })

    it('preserves the API key when clearing model', () => {
      useAIStore.getState().setApiKey('suggestions', 'sk-test')
      useAIStore.getState().setModel('suggestions', 'openai/gpt-4o')
      useAIStore.getState().clearModel('suggestions')

      const config = useAIStore.getState().useCaseConfigs.suggestions
      expect(config.apiKey).toBe('sk-test')
      expect(config.model).toBeNull()
    })
  })

  describe('getConfig', () => {
    it('returns the config for a specific use case', () => {
      useAIStore.getState().setApiKey('suggestions', 'sk-test')
      useAIStore.getState().setModel('suggestions', 'openai/gpt-4o')

      const config = useAIStore.getState().getConfig('suggestions')
      expect(config.apiKey).toBe('sk-test')
      expect(config.model).toBe('openai/gpt-4o')
    })

    it('returns defaults when use case has no configuration', () => {
      const config = useAIStore.getState().getConfig('transform')
      expect(config.apiKey).toBeNull()
      expect(config.model).toBeNull()
    })
  })
})

function storageSnapshot(): Record<string, string> {
  return Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)!]))
}

describe('useAIStore persistence', () => {
  beforeEach(() => {
    localStorage.clear()
    useAIStore.setState({ useCaseConfigs: aiConfigRows() })
  })

  it("stores what it writes under the page owner's key, in the shape the fixtures build", () => {
    setPageOwnerForTests('userA')
    useAIStore.getState().setApiKey('suggestions', 'fake-key-1')

    expect(JSON.parse(localStorage.getItem('tiddly:u:userA:ai-config')!)).toEqual(
      JSON.parse(storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } }))),
    )
    expect(localStorage.getItem('ai-config')).toBeNull()
  })

  it('writes nothing on a page with no owner, with entries stored for dev-user and another account', () => {
    localStorage.setItem('tiddly:u:dev-user:ai-config', storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-dev', model: null } })))
    localStorage.setItem('tiddly:u:userB:ai-config', storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-b', model: null } })))
    const before = storageSnapshot()

    useAIStore.getState().clearAllKeys()
    useAIStore.getState().setApiKey('suggestions', 'fake-key-1')

    expect(storageSnapshot()).toEqual(before)
  })

  it('does not throw out of setApiKey when localStorage throws', () => {
    setPageOwnerForTests('userA')
    const setItem = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')!
    Object.defineProperty(Storage.prototype, 'setItem', { configurable: true, value: () => { throw new Error('QuotaExceededError') } })
    try {
      expect(() => useAIStore.getState().setApiKey('suggestions', 'fake-key-1')).not.toThrow()
    } finally {
      Object.defineProperty(Storage.prototype, 'setItem', setItem)
    }
    expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('fake-key-1')
  })

  it("loads from the page owner's key and leaves the stored value unchanged", async () => {
    setPageOwnerForTests('userA')
    const stored = storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } }))
    localStorage.setItem('tiddly:u:userA:ai-config', stored)
    localStorage.setItem('tiddly:u:userB:ai-config', storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-b', model: null } })))

    await useAIStore.persist.rehydrate()

    expect(useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBe('fake-key-1')
    expect(localStorage.getItem('tiddly:u:userA:ai-config')).toBe(stored)
  })

  it('loads a stored map with only a suggestions row as all four rows, with the actions still working', async () => {
    setPageOwnerForTests('userA')
    localStorage.setItem('tiddly:u:userA:ai-config', storedAIConfig({ suggestions: { apiKey: 'fake-key-1', model: null } }))

    await useAIStore.persist.rehydrate()

    expect(useAIStore.getState().useCaseConfigs).toEqual(aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } }))
    useAIStore.getState().setModel('chat', 'openai/gpt-4o')
    expect(useAIStore.getState().getConfig('chat')).toEqual({ apiKey: null, model: 'openai/gpt-4o' })
  })

  it('loads a stored key or model that is blank or not a string as empty', async () => {
    setPageOwnerForTests('userA')
    localStorage.setItem('tiddly:u:userA:ai-config', storedAIConfig({
      ...aiConfigRows(),
      suggestions: { apiKey: '   ', model: 42 },
      chat: { apiKey: 7, model: '' },
    }))

    await useAIStore.persist.rehydrate()

    expect(useAIStore.getState().useCaseConfigs).toEqual(aiConfigRows())
  })

  it('keeps the configuration in memory when nothing is stored, and when the stored map is not an object', async () => {
    // Before the owner: a set on an owned page writes the entry.
    useAIStore.setState({ useCaseConfigs: aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } }) })
    setPageOwnerForTests('userA')
    expect(localStorage.getItem('tiddly:u:userA:ai-config')).toBeNull()

    await useAIStore.persist.rehydrate()
    expect(useAIStore.getState().useCaseConfigs).toEqual(aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } }))

    localStorage.setItem('tiddly:u:userA:ai-config', storedAIConfig(null))
    await useAIStore.persist.rehydrate()
    expect(useAIStore.getState().useCaseConfigs).toEqual(aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } }))
  })

  it('does not load when the module is created', async () => {
    vi.resetModules()
    const session = await import('../utils/pageSession')
    session.setPageOwnerForTests('userA')
    localStorage.setItem('tiddly:u:userA:ai-config', storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } })))
    localStorage.setItem('ai-config', storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-unowned', model: null } })))
    try {
      const fresh = await import('./aiStore')
      expect(fresh.useAIStore.persist.hasHydrated()).toBe(false)
      expect(fresh.useAIStore.getState().useCaseConfigs.suggestions.apiKey).toBeNull()
    } finally {
      session.resetPageForTests()
    }
  })
})

describe('reading a stored AI configuration', () => {
  function read(useCaseConfigs: unknown): ReturnType<typeof readStoredAIConfig> {
    return readStoredAIConfig(storedAIConfig(useCaseConfigs))
  }

  it('reads a map as well-formed when every use case has a row whose key and model are each a string or null', () => {
    expect(read(aiConfigRows({ chat: { apiKey: 'k', model: null } }))?.wellFormed).toBe(true)
    expect(read({ ...aiConfigRows(), unknown: 5 })?.wellFormed).toBe(true)
  })

  it.each([
    { label: 'a missing row', map: { suggestions: { apiKey: 'k', model: null } } },
    { label: 'a row that is null', map: { ...aiConfigRows(), chat: null } },
    { label: 'a row that is an array', map: { ...aiConfigRows(), chat: [] } },
    { label: 'a key that is a number', map: { ...aiConfigRows(), chat: { apiKey: 5, model: null } } },
    { label: 'a missing model', map: { ...aiConfigRows(), chat: { apiKey: null } } },
  ])('reads a map with $label as not well-formed', ({ map }) => {
    expect(read(map)?.wellFormed).toBe(false)
  })

  it('gives a map with only a suggestions row all four rows', () => {
    expect(read({ suggestions: { apiKey: 'fake-key-1', model: 'openai/gpt-4o' } })?.configs).toEqual(
      aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: 'openai/gpt-4o' } }),
    )
  })

  it('gives a row that is not an object the default, a key that is not a string null, and drops unknown use cases', () => {
    expect(read({
      suggestions: 'fake-key-1',
      transform: { apiKey: 42, model: 'openai/gpt-4o' },
      chat: null,
      unknown_use_case: { apiKey: 'fake-other', model: null },
    })?.configs).toEqual(aiConfigRows({ transform: { apiKey: null, model: 'openai/gpt-4o' } }))
  })

  it('reads an empty or whitespace-only key or model as null', () => {
    expect(read({
      ...aiConfigRows(),
      suggestions: { apiKey: '', model: '   ' },
      chat: { apiKey: ' fake-key-1 ', model: '\t' },
    })?.configs).toEqual(aiConfigRows({ chat: { apiKey: ' fake-key-1 ', model: null } }))
  })

  it.each([
    { label: 'text that is not JSON', value: '{not json' },
    { label: 'a value with no state', value: JSON.stringify({ version: 0 }) },
    { label: 'a map that is null', value: storedAIConfig(null) },
    { label: 'a map that is an array', value: storedAIConfig([]) },
  ])('reads nothing from $label', ({ value }) => {
    expect(readStoredAIConfig(value)).toBeNull()
  })
})
