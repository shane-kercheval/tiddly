import { describe, it, expect, beforeEach } from 'vitest'
import {
  DEFAULT_RETURN_TO,
  toSafeReturnTo,
  parseSafeReturnTo,
  getAutoOpenedReturnTo,
  markAutoOpenedReturnTo,
  clearAutoOpenedReturnTo,
} from './returnTo'

describe('parseSafeReturnTo', () => {
  it('accepts /app and /app/... paths with query string and hash', () => {
    expect(parseSafeReturnTo('/app')).toBe('/app')
    expect(parseSafeReturnTo('/app/content')).toBe('/app/content')
    expect(parseSafeReturnTo('/app/delete-account')).toBe('/app/delete-account')
    expect(parseSafeReturnTo('/app/save-shared/notes/tok')).toBe('/app/save-shared/notes/tok')
    expect(parseSafeReturnTo('/app/settings/tokens?x=1&a=b%2Bc#y')).toBe(
      '/app/settings/tokens?x=1&a=b%2Bc#y',
    )
    expect(parseSafeReturnTo('/app?tab=all#top')).toBe('/app?tab=all#top')
  })

  it('rejects paths outside /app, including /app-anything and public routes', () => {
    expect(parseSafeReturnTo('/app-anything')).toBeNull()
    expect(parseSafeReturnTo('/application')).toBeNull()
    expect(parseSafeReturnTo('/')).toBeNull()
    expect(parseSafeReturnTo('/privacy')).toBeNull()
    expect(parseSafeReturnTo('/shared/notes/abc')).toBeNull()
    expect(parseSafeReturnTo('/shared/notes/abc?ref=1')).toBeNull()
  })

  it('rejects path traversal out of /app', () => {
    expect(parseSafeReturnTo('/app/..')).toBeNull()
    expect(parseSafeReturnTo('/app/../privacy')).toBeNull()
    expect(parseSafeReturnTo('/app/settings/../../privacy')).toBeNull()
    expect(parseSafeReturnTo('/app/%2e%2e/privacy')).toBeNull()
    expect(parseSafeReturnTo('/app/%2E%2E/privacy')).toBeNull()
  })

  it('rejects protocol-relative, backslash, absolute, and control-character inputs', () => {
    expect(parseSafeReturnTo('//evil.example.com')).toBeNull()
    expect(parseSafeReturnTo('//evil.example.com/app/content')).toBeNull()
    expect(parseSafeReturnTo('/\\evil.example.com')).toBeNull()
    expect(parseSafeReturnTo('/\\/evil.example.com')).toBeNull()
    expect(parseSafeReturnTo('/app\\..\\evil')).toBeNull()
    expect(parseSafeReturnTo('https://evil.example.com/app/content')).toBeNull()
    expect(parseSafeReturnTo('http://evil.example.com/app/content')).toBeNull()
    expect(parseSafeReturnTo('javascript:alert(1)')).toBeNull()
    expect(parseSafeReturnTo('/app/content\r\nSet-Cookie: a=b')).toBeNull()
    expect(parseSafeReturnTo('/app/content\u0000')).toBeNull()
  })

  it('rejects non-path and non-string values', () => {
    expect(parseSafeReturnTo('app/content')).toBeNull()
    expect(parseSafeReturnTo('')).toBeNull()
    expect(parseSafeReturnTo(undefined)).toBeNull()
    expect(parseSafeReturnTo(null)).toBeNull()
    expect(parseSafeReturnTo(42)).toBeNull()
    expect(parseSafeReturnTo({ returnTo: '/app/content' })).toBeNull()
  })
})

describe('toSafeReturnTo', () => {
  it('returns valid /app targets unchanged', () => {
    expect(toSafeReturnTo('/app')).toBe('/app')
    expect(toSafeReturnTo('/app/save-shared/notes/tok')).toBe('/app/save-shared/notes/tok')
    expect(toSafeReturnTo('/app/settings/tokens?x=1#y')).toBe('/app/settings/tokens?x=1#y')
  })

  it('falls back to /app/content for paths outside /app, traversal, and off-origin inputs', () => {
    expect(toSafeReturnTo('/shared/notes/abc')).toBe('/app/content')
    expect(toSafeReturnTo('/app-anything')).toBe('/app/content')
    expect(toSafeReturnTo('/app/../privacy')).toBe('/app/content')
    expect(toSafeReturnTo('/app/%2e%2e/privacy')).toBe('/app/content')
    expect(toSafeReturnTo('//evil.example.com')).toBe('/app/content')
    expect(toSafeReturnTo('/\\evil.example.com')).toBe('/app/content')
    expect(toSafeReturnTo('/app\\..\\evil')).toBe('/app/content')
    expect(toSafeReturnTo('https://evil.example.com')).toBe('/app/content')
    expect(toSafeReturnTo('app/content')).toBe('/app/content')
    expect(toSafeReturnTo('')).toBe('/app/content')
    expect(toSafeReturnTo(undefined)).toBe('/app/content')
    expect(toSafeReturnTo(null)).toBe('/app/content')
    expect(toSafeReturnTo(42)).toBe('/app/content')
    expect(toSafeReturnTo({ returnTo: '/x' })).toBe('/app/content')
    expect(DEFAULT_RETURN_TO).toBe('/app/content')
  })
})

describe('auto-opened returnTo storage helpers', () => {
  beforeEach(() => {
    sessionStorage.clear()
  })

  it('tracks and clears the auto-opened return target in sessionStorage', () => {
    expect(getAutoOpenedReturnTo()).toBeNull()

    markAutoOpenedReturnTo('/app/delete-account')
    expect(getAutoOpenedReturnTo()).toBe('/app/delete-account')

    clearAutoOpenedReturnTo()
    expect(getAutoOpenedReturnTo()).toBeNull()
  })
})
