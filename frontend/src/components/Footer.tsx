import { Link, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { SUPPORT_EMAIL } from '../constants/support'

/**
 * An open table of contents can narrow the footer independently of the viewport.
 * Use the footer width to switch layouts so wrapped links fit without clipping.
 */
export function Footer(): ReactNode {
  const { pathname } = useLocation()
  const isPublicShare = /^\/shared\/(?:bookmarks|notes|prompts)\/[^/]+\/?$/i.test(pathname)
  const reportHref = isPublicShare
    ? `mailto:${SUPPORT_EMAIL}?subject=Report%20a%20shared%20page&body=${encodeURIComponent(window.location.origin + pathname)}`
    : undefined

  return (
    <footer className="@container bg-white border-t border-gray-100 mt-auto py-2 @3xl:py-0 @3xl:h-12 shrink-0 flex items-center">
      <div className="max-w-5xl mx-auto px-6 sm:px-8 lg:px-12 w-full">
        <div className="flex flex-col @3xl:flex-row items-center justify-between gap-1 @3xl:gap-0">
          {/* gap-x (not space-x) so wrapped rows stay evenly spaced. */}
          <div className="flex flex-wrap justify-center items-center gap-x-6 gap-y-1 text-sm text-gray-500">
            <Link
              to="/docs"
              className="hover:text-gray-900 transition-colors"
            >
              Docs
            </Link>
            <Link
              to="/privacy"
              className="hover:text-gray-900 transition-colors"
            >
              Privacy Policy
            </Link>
            <Link
              to="/terms"
              className="hover:text-gray-900 transition-colors"
            >
              Terms of Service
            </Link>
            <a
              href="https://github.com/shane-kercheval/tiddly/blob/main/LICENSE"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-gray-900 transition-colors"
            >
              License
            </a>
            <a
              href="https://github.com/shane-kercheval/tiddly"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-gray-900 transition-colors"
            >
              GitHub
            </a>
            {reportHref && (
              <a href={reportHref} className="hover:text-gray-900 transition-colors">
                Report this page
              </a>
            )}
          </div>
          <div className="text-sm text-gray-400 text-center">
            © 2025 Tiddly. Operated by Shane Kercheval.
          </div>
        </div>
      </div>
    </footer>
  )
}
