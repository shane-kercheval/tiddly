export const DEFAULT_RETURN_TO = '/app/content'

export interface ReturnToNavigationState {
  autoOpenSignIn?: boolean
}

const PLACEHOLDER_ORIGIN = 'https://placeholder.invalid'

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

/**
 * Validate a post-login `returnTo` target and return null when unsafe or absent.
 *
 * URL parsing normalizes dot segments (including `%2e%2e`) before checking the
 * `/app` prefix, preventing traversal out of `/app` and off-origin redirects
 * (backslashes are rejected upfront because browsers normalize `\` to `/`).
 */
export function parseSafeReturnTo(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    hasControlChar(value)
  ) {
    return null
  }

  let parsed: URL
  try {
    parsed = new URL(value, PLACEHOLDER_ORIGIN)
  } catch {
    return null
  }

  if (parsed.origin !== PLACEHOLDER_ORIGIN) {
    return null
  }

  if (parsed.pathname !== '/app' && !parsed.pathname.startsWith('/app/')) {
    return null
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`
}

/** Sanitize a post-login `returnTo` target, falling back to `/app/content`. */
export function toSafeReturnTo(value: unknown): string {
  return parseSafeReturnTo(value) ?? DEFAULT_RETURN_TO
}
