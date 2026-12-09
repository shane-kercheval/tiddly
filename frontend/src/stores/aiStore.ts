/**
 * Zustand store for AI configuration — per-use-case API keys and model overrides.
 * Persisted to localStorage under the page owner's account key, so another
 * account on the same browser never reads it. API keys are never sent to our
 * backend for storage — they're forwarded via X-LLM-Api-Key header on each AI request.
 *
 * This module must not import `config`: the test setup loads the account
 * storage module it depends on.
 */
import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import { readAccountEntry, removeAccountEntry, writeAccountEntry } from '../utils/accountStorage'

/** Use cases matching the backend AIUseCase enum values. */
export type AIUseCase = 'suggestions' | 'transform' | 'auto_complete' | 'chat'

/** Use cases that have shipped frontend features. Others show "Coming soon". */
export const ACTIVE_USE_CASES = new Set<AIUseCase>(['suggestions'])

/** All use cases in display order. */
export const ALL_USE_CASES: AIUseCase[] = ['suggestions', 'transform', 'auto_complete', 'chat']

/** Per-use-case configuration. */
export interface UseCaseConfig {
  apiKey: string | null
  model: string | null  // null = platform default
}

const DEFAULT_CONFIG: UseCaseConfig = { apiKey: null, model: null }

export function defaultConfigs(): Record<AIUseCase, UseCaseConfig> {
  return {
    suggestions: { ...DEFAULT_CONFIG },
    transform: { ...DEFAULT_CONFIG },
    auto_complete: { ...DEFAULT_CONFIG },
    chat: { ...DEFAULT_CONFIG },
  }
}

/** The persisted entry's base name, under each account's prefix. */
export const AI_CONFIG_STORAGE_NAME = 'ai-config'
const AI_CONFIG_VERSION = 0

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringOrNull(value: unknown): boolean {
  return value === null || typeof value === 'string'
}

function nonBlankString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** True when every use case has a row whose key and model are each a string or null, which is what this store writes. */
function isWellFormedUseCaseConfigs(map: Record<string, unknown>): boolean {
  return ALL_USE_CASES.every((useCase) => {
    const row = map[useCase]
    return isPlainObject(row) && isStringOrNull(row.apiKey) && isStringOrNull(row.model)
  })
}

/**
 * A row for every use case, keeping a key or model only when it is a string
 * that is not blank, and dropping use cases the app does not know. SettingsAI
 * reads every use case's row.
 */
function normalizeUseCaseConfigs(map: Record<string, unknown>): Record<AIUseCase, UseCaseConfig> {
  const configs = defaultConfigs()
  for (const useCase of ALL_USE_CASES) {
    const row = map[useCase]
    if (isPlainObject(row)) configs[useCase] = { apiKey: nonBlankString(row.apiKey), model: nonBlankString(row.model) }
  }
  return configs
}

export function hasKeyOrModel(configs: Record<AIUseCase, UseCaseConfig>): boolean {
  return ALL_USE_CASES.some((useCase) => configs[useCase].apiKey !== null || configs[useCase].model !== null)
}

/** The value persist writes for this store, for code that stores a configuration without the store. */
export function serializeAIConfig(useCaseConfigs: Record<AIUseCase, UseCaseConfig>): string {
  return JSON.stringify({ state: { useCaseConfigs }, version: AI_CONFIG_VERSION })
}

/**
 * The map in a value persist wrote for this store, with a row for every use
 * case, and whether it was in the shape this store writes. Null when the value
 * holds no map.
 */
export function readStoredAIConfig(value: string): { configs: Record<AIUseCase, UseCaseConfig>; wellFormed: boolean } | null {
  let map: unknown
  try {
    map = (JSON.parse(value) as { state?: { useCaseConfigs?: unknown } } | null)?.state?.useCaseConfigs
  } catch {
    return null
  }
  if (!isPlainObject(map)) return null
  return { configs: normalizeUseCaseConfigs(map), wellFormed: isWellFormedUseCaseConfigs(map) }
}

// Looks up the page owner's key on every call, so a page with no owner reads
// and writes nothing; a full storage does not throw out of a setter.
const accountStorage: StateStorage = {
  getItem: (name) => readAccountEntry(name),
  setItem: (name, value) => writeAccountEntry(name, value),
  removeItem: (name) => removeAccountEntry(name),
}

interface AIState {
  useCaseConfigs: Record<AIUseCase, UseCaseConfig>
}

interface AIActions {
  setApiKey: (useCase: AIUseCase, key: string) => void
  clearApiKey: (useCase: AIUseCase) => void
  clearAllKeys: () => void
  setModel: (useCase: AIUseCase, modelId: string) => void
  clearModel: (useCase: AIUseCase) => void
  getConfig: (useCase: AIUseCase) => UseCaseConfig
}

type AIStore = AIState & AIActions

export const useAIStore = create<AIStore>()(
  persist(
    (set, get) => ({
      useCaseConfigs: defaultConfigs(),

      setApiKey: (useCase: AIUseCase, key: string) => {
        set((state) => ({
          useCaseConfigs: {
            ...state.useCaseConfigs,
            [useCase]: { ...state.useCaseConfigs[useCase], apiKey: key },
          },
        }))
      },

      clearApiKey: (useCase: AIUseCase) => {
        set((state) => ({
          useCaseConfigs: {
            ...state.useCaseConfigs,
            [useCase]: { apiKey: null, model: null },
          },
        }))
      },

      clearAllKeys: () => {
        set({ useCaseConfigs: defaultConfigs() })
      },

      setModel: (useCase: AIUseCase, modelId: string) => {
        set((state) => ({
          useCaseConfigs: {
            ...state.useCaseConfigs,
            [useCase]: { ...state.useCaseConfigs[useCase], model: modelId },
          },
        }))
      },

      clearModel: (useCase: AIUseCase) => {
        set((state) => ({
          useCaseConfigs: {
            ...state.useCaseConfigs,
            [useCase]: { ...state.useCaseConfigs[useCase], model: null },
          },
        }))
      },

      getConfig: (useCase: AIUseCase) => {
        return get().useCaseConfigs[useCase] ?? DEFAULT_CONFIG
      },
    }),
    {
      name: AI_CONFIG_STORAGE_NAME,
      version: AI_CONFIG_VERSION,
      storage: createJSONStorage(() => accountStorage),
      // Loaded once, when the page records its owner (preparePageOwner): before that there is no key.
      skipHydration: true,
      // Persist replaces the whole state with what this returns, so it keeps the actions. A stored map may lack a row
      // for a use case added since it was written.
      merge: (persisted, current) => {
        const map = isPlainObject(persisted) ? persisted.useCaseConfigs : undefined
        return isPlainObject(map) ? { ...current, useCaseConfigs: normalizeUseCaseConfigs(map) } : current
      },
    },
  ),
)
