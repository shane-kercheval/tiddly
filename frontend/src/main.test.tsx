import { describe, it, expect, vi, afterEach } from 'vitest'
import type * as PageSession from './utils/pageSession'

const mocks = vi.hoisted(() => ({
  devMode: false,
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
}))
vi.mock('./utils/replaceLocation', () => ({ replaceLocation: vi.fn(), reloadPage: vi.fn() }))

/**
 * Loads main.tsx in a fresh module registry. The test setup holds the copy of
 * pageSession loaded before the reset, so this returns the copy main.tsx uses.
 */
async function loadMain(devMode: boolean): Promise<{ pageSession: typeof PageSession; ownerAtRender: () => string | null | undefined }> {
  vi.resetModules()
  mocks.devMode = devMode
  const pageSession = await import('./utils/pageSession')
  let ownerAtRender: string | null | undefined
  mocks.onRender = () => { ownerAtRender = pageSession.getPageSnapshot().ownerId }
  await import('./main')
  return { pageSession, ownerAtRender: () => ownerAtRender }
}

describe('main.tsx', () => {
  let loaded: typeof PageSession | undefined

  afterEach(() => {
    loaded?.resetPageForTests()
    loaded = undefined
    mocks.onRender = null
  })

  it('records the dev user as the page owner before the first render in dev mode', async () => {
    const { pageSession, ownerAtRender } = await loadMain(true)
    loaded = pageSession

    expect(ownerAtRender()).toBe(pageSession.DEV_USER_ID)
  })

  it('records no owner outside dev mode', async () => {
    const { pageSession, ownerAtRender } = await loadMain(false)
    loaded = pageSession

    expect(ownerAtRender()).toBeNull()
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
