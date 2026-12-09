import { describe, it, expect, vi, afterEach } from 'vitest'
import type * as PageSession from './utils/pageSession'
import { aiConfigRows, storedAIConfig } from './test/aiConfigStorage'

const mocks = vi.hoisted(() => ({
  devMode: false,
  devModeFlagSet: false,
  onRender: null as (() => void) | null,
}))

vi.mock('react-dom/client', () => ({
  createRoot: () => ({ render: () => mocks.onRender?.() }),
}))
vi.mock('./App.tsx', () => ({ default: () => null }))
vi.mock('@tanstack/react-query-devtools', () => ({ ReactQueryDevtools: () => null }))
vi.mock('./config', () => ({
  config: { apiUrl: 'http://localhost:8000', clerk: { publishableKey: '' } },
  get isDevMode() {
    return mocks.devMode
  },
  get isDevModeFlagSet() {
    return mocks.devModeFlagSet
  },
}))
vi.mock('./utils/replaceLocation', () => ({ replaceLocation: vi.fn(), reloadPage: vi.fn() }))

/**
 * Loads main.tsx in a fresh module registry. The test setup holds the copy of
 * pageSession loaded before the reset, so this returns the copy main.tsx uses.
 */
async function loadMain(devMode: boolean, devModeFlagSet = devMode): Promise<{
  pageSession: typeof PageSession
  ownerAtRender: () => string | null | undefined
  apiKeyAtRender: () => string | null | undefined
}> {
  vi.resetModules()
  mocks.devMode = devMode
  mocks.devModeFlagSet = devModeFlagSet
  const pageSession = await import('./utils/pageSession')
  const { useAIStore } = await import('./stores/aiStore')
  let ownerAtRender: string | null | undefined
  let apiKeyAtRender: string | null | undefined
  mocks.onRender = () => {
    ownerAtRender = pageSession.getPageSnapshot().ownerId
    apiKeyAtRender = useAIStore.getState().useCaseConfigs.suggestions.apiKey
  }
  await import('./main')
  return { pageSession, ownerAtRender: () => ownerAtRender, apiKeyAtRender: () => apiKeyAtRender }
}

const UNOWNED_DRAFT = JSON.stringify({ data: { title: 'Unowned' }, savedAt: 100 })
const UNOWNED_AI = storedAIConfig(aiConfigRows({ suggestions: { apiKey: 'fake-key-1', model: null } }))

function storeUnownedEntries(): void {
  localStorage.setItem('tiddly:draft:note:new', UNOWNED_DRAFT)
  localStorage.setItem('ai-config', UNOWNED_AI)
}

describe('main.tsx', () => {
  let loaded: typeof PageSession | undefined

  afterEach(() => {
    loaded?.resetPageForTests()
    loaded = undefined
    mocks.onRender = null
    localStorage.clear()
  })

  it('records the dev user as the page owner before the first render in dev mode', async () => {
    const { pageSession, ownerAtRender } = await loadMain(true)
    loaded = pageSession

    expect(ownerAtRender()).toBe(pageSession.DEV_USER_ID)
  })

  it('gives the unowned entries to the dev user and loads the moved key before the first render when VITE_DEV_MODE is true', async () => {
    storeUnownedEntries()

    const { pageSession, apiKeyAtRender } = await loadMain(true, true)
    loaded = pageSession

    expect(localStorage.getItem('tiddly:u:dev-user:draft:note:new')).toBe(UNOWNED_DRAFT)
    expect(localStorage.getItem('tiddly:u:dev-user:ai-config')).toBe(UNOWNED_AI)
    expect(localStorage.getItem('tiddly:unowned-storage-claimed')).toBe('dev-user')
    expect(localStorage.getItem('tiddly:draft:note:new')).toBeNull()
    expect(localStorage.getItem('ai-config')).toBeNull()
    expect(apiKeyAtRender()).toBe('fake-key-1')
  })

  it('records the dev user and claims nothing when dev mode comes only from a missing Clerk key', async () => {
    storeUnownedEntries()

    const { pageSession, ownerAtRender } = await loadMain(true, false)
    loaded = pageSession

    expect(ownerAtRender()).toBe(pageSession.DEV_USER_ID)
    expect(localStorage.getItem('tiddly:draft:note:new')).toBe(UNOWNED_DRAFT)
    expect(localStorage.getItem('ai-config')).toBe(UNOWNED_AI)
    expect(localStorage.getItem('tiddly:unowned-storage-claimed')).toBeNull()
    expect(Object.keys(localStorage).filter((key) => key.startsWith('tiddly:u:dev-user:'))).toEqual([])
  })

  it('loads the dev user\'s stored key before the first render', async () => {
    localStorage.setItem('tiddly:u:dev-user:ai-config', UNOWNED_AI)

    const { pageSession, apiKeyAtRender } = await loadMain(true, false)
    loaded = pageSession

    expect(apiKeyAtRender()).toBe('fake-key-1')
  })

  it('records no owner and claims nothing outside dev mode', async () => {
    storeUnownedEntries()

    const { pageSession, ownerAtRender } = await loadMain(false)
    loaded = pageSession

    expect(ownerAtRender()).toBeNull()
    expect(localStorage.getItem('tiddly:draft:note:new')).toBe(UNOWNED_DRAFT)
    expect(localStorage.getItem('ai-config')).toBe(UNOWNED_AI)
    expect(localStorage.getItem('tiddly:unowned-storage-claimed')).toBeNull()
  })

  it('registers the back/forward-cache listeners itself, with App not loaded', async () => {
    const { pageSession } = await loadMain(true)
    loaded = pageSession
    const event = new Event('pagehide')
    Object.defineProperty(event, 'persisted', { value: true })

    window.dispatchEvent(event)

    expect(pageSession.getPageSnapshot().closedReason).toBe('set-aside')
  })
})
