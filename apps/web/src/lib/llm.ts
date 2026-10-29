/**
 * The LLM providers and models the settings form offers.
 *
 * Both fields are still free text on the wire: the API accepts any provider
 * (40 chars) and any model (120 chars), and `llmConfigForProvider` falls back
 * to `LLM_BASE_URL` for a provider it does not know. This module only decides
 * what the dropdown and the suggestion list show, so an unknown name is a
 * typo the user can still save — not a value the form refuses.
 *
 * The NVIDIA list was read from `GET /v1/models` on the configured key. The
 * others are the names those providers publish; they are suggestions, not a
 * promise that the key has access.
 */

export interface LlmProvider {
  /** What the API stores in `settings.llm.provider`. */
  value: string
  /** What the dropdown shows. */
  label: string
}

/** Must match `LLM_PROVIDER_BASE_URLS` in packages/llm. */
export const LLM_PROVIDERS: LlmProvider[] = [
  { value: 'nvidia', label: 'NVIDIA NIM — integrate.api.nvidia.com' },
  { value: 'openrouter', label: 'OpenRouter — openrouter.ai' },
  { value: 'openai', label: 'OpenAI — api.openai.com' },
  { value: 'ollama', label: 'Ollama — lokal' },
]

/**
 * Model ids worth trying, per provider.
 *
 * NVIDIA and OpenRouter were read from their live catalogs: NVIDIA from
 * `GET /v1/models` on the configured key, OpenRouter from its public model list
 * filtered to the entries that cost nothing. Both are still only a starting
 * point — the field accepts any id, so a model added later is one keystroke
 * away instead of a code change.
 */
export const LLM_MODELS: Record<string, string[]> = {
  nvidia: [
    'nvidia/nemotron-3-ultra-550b-a55b',
    'nvidia/nemotron-3-super-120b-a12b',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-nano-3-30b-a3b',
    'nvidia/llama-3.1-nemotron-70b-instruct',
    'nvidia/llama-3.1-nemotron-ultra-253b-v1',
    'nvidia/nemotron-4-340b-instruct',
    'mistralai/mistral-large-2-instruct',
    'openai/gpt-oss-20b',
  ],
  openrouter: [
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'nvidia/nemotron-3.5-lightning:free',
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
    'thinkingmachines/inkling:free',
    'openrouter/free',
  ],
  openai: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
  ollama: ['llama3.1', 'qwen2.5', 'mistral'],
}

/**
 * The model suggestions for a provider.
 *
 * An unknown provider (a typo, or one added to the backend first) gets an
 * empty list instead of another provider's models: suggesting a model that
 * cannot exist on that endpoint would be worse than suggesting nothing.
 */
export function modelsForProvider(provider: string): string[] {
  return LLM_MODELS[provider.trim().toLowerCase()] ?? []
}

/** True when the value is one of the providers the dropdown lists. */
export function isKnownProvider(provider: string): boolean {
  const key = provider.trim().toLowerCase()
  return LLM_PROVIDERS.some((option) => option.value === key)
}

/**
 * The options of the model dropdown.
 *
 * The stored model is kept as an extra option when the catalog does not list
 * it: a model typed before this became a dropdown, or one the provider added
 * after this file was written, must stay selected instead of silently turning
 * into an empty control that the next save would overwrite.
 */
export function modelOptions(provider: string, current: string): string[] {
  const models = modelsForProvider(provider)
  const value = current.trim()
  if (value === '' || models.includes(value)) return models
  return [...models, value]
}
