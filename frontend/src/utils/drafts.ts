import { accountKey } from './accountStorage'

/**
 * The page owner's autosave key for an item, e.g. `tiddly:u:<userId>:draft:note:<id>`
 * (or `...:new`), or null on a page with no owner, which stores no draft.
 */
export function draftKey(type: 'bookmark' | 'note' | 'prompt', id: string): string | null {
  return accountKey(`draft:${type}:${id}`)
}

