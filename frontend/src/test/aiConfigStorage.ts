/**
 * Fixtures for the AI configuration as the store persists it. `aiStore.test.ts`
 * pins `storedAIConfig` to what the store actually writes.
 */
import type { AIUseCase, UseCaseConfig } from '../stores/aiStore'

/** A full map of the four use cases, with no key and no model except where given. */
export function aiConfigRows(rows: Partial<Record<AIUseCase, UseCaseConfig>> = {}): Record<AIUseCase, UseCaseConfig> {
  return {
    suggestions: { apiKey: null, model: null },
    transform: { apiKey: null, model: null },
    auto_complete: { apiKey: null, model: null },
    chat: { apiKey: null, model: null },
    ...rows,
  }
}

/** The value Zustand's persist writes for the AI store: `{ state: { useCaseConfigs }, version: 0 }`. */
export function storedAIConfig(useCaseConfigs: unknown): string {
  return JSON.stringify({ state: { useCaseConfigs }, version: 0 })
}
