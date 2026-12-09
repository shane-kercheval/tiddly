export function replaceLocation(path: string): void {
  window.location.replace(path)
}

/** Unlike replaceLocation with the page's own URL, a reload loads a new document even when the URL has a fragment. */
export function reloadPage(): void {
  window.location.reload()
}
