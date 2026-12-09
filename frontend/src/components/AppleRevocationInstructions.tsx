import type { ReactNode } from 'react'

export function AppleRevocationInstructions(): ReactNode {
  return (
    <section className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-700">
      <h2 className="font-semibold text-gray-900">Signed in with Apple?</h2>
      <p>Deleting your Tiddly account does not disconnect Tiddly from your Apple Account.</p>
      <p>
        If you signed in with Apple, open Settings on your iPhone or iPad after deleting your Tiddly account.
        Tap your name, then tap Sign in with Apple.
        Select Tiddly, tap Delete, and follow the prompts.
        You can also manage this in System Settings on a Mac or at account.apple.com.
      </p>
      <a className="inline-flex min-h-11 items-center font-medium text-blue-800 underline" href="https://support.apple.com/en-us/102571">
        Apple Support instructions
      </a>
    </section>
  )
}
