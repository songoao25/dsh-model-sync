// Shared fixtures for the dsh-model-sync unit tests. Everything here is
// synthetic inline data: no network, no credentials, no /tmp files.

export function makeCore(overrides = {}) {
  return { id: 'model-a', name: 'model-a', ...overrides }
}

export function makeExisting(overrides = {}) {
  return { id: 'model-a', name: 'Model A', ...overrides }
}

/** An enriched opencode-style listing entry (name/limit/modalities/api). */
export function enrichedEntry(overrides = {}) {
  return {
    id: 'enriched-model',
    name: 'Enriched Model',
    type: 'chat',
    limit: { context: 128000, output: 8192 },
    modalities: { input: ['text', 'image/png'], output: ['text'] },
    recommended_api: 'chat-completions',
    api: {
      'chat-completions': { base_url: 'https://enriched.example/v1' },
      'anthropic-messages': { baseURL: 'https://enriched.example/anthropic' },
    },
    ...overrides,
  }
}

/** A google-generative-ai listing entry. */
export function googleEntry(overrides = {}) {
  return {
    name: 'models/gemini-test',
    displayName: 'Gemini Test',
    inputTokenLimit: 1000000,
    outputTokenLimit: 8192,
    supportedGenerationMethods: ['generateContent', 'streamGenerateContent'],
    ...overrides,
  }
}

/** A models.dev provider entry. */
export function modelsDevEntry(overrides = {}) {
  return {
    name: 'Dev Model',
    limit: { context: 64000, output: 4096 },
    modalities: { input: ['text', 'image/png'], output: ['text'] },
    type: 'chat',
    ...overrides,
  }
}
