# Provider coverage matrix

Generated from `src/provider-table.generated.js` (pi-ai 1.11.0 catalog data bundled with DSH 0.4.0-rc.2) via `scripts/coverage-report.mjs`.
A route is only synced when it is configured in the profile (`llm-pi-ai`
dictionary or a provider row). Unconfigured providers cost nothing.

| Provider | Catalog chat models | Live mode | Listing API | Listing base URL | models.dev source | New ids inline (no route api declared) | Class |
|---|---:|---|---|---|---|---|---|
| amazon-bedrock | 215 | none | - | - | amazon-bedrock | true | models.dev only |
| ant-ling | 5 | protocol | openai-completions | https://api.ant-ling.com/v1 | - | true | live-first |
| anthropic | 18 | protocol | anthropic-messages | https://api.anthropic.com | anthropic | true | live-first |
| azure | 40 | none | - | - | azure | false | models.dev only |
| baseten | 16 | protocol | openai-completions | https://inference.baseten.co/v1 | baseten | true | live-first |
| cerebras | 3 | protocol | openai-completions | https://api.cerebras.ai/v1 | cerebras | true | live-first |
| cloudflare-ai-gateway | 50 | none | - | - | cloudflare-ai-gateway | false | models.dev only |
| cloudflare-workers-ai | 14 | none | - | - | cloudflare-workers-ai | true | models.dev only |
| deepseek | 2 | protocol | openai-completions | https://api.deepseek.com | deepseek | true | live-first |
| fireworks | 73 | manual | openai-completions | https://api.fireworks.ai/inference/v1 | fireworks-ai | false | live-first |
| github-copilot | 30 | none | - | - | - | false | not auto-refreshed |
| google-ai-ultra | 5 | none | - | - | - | true | not auto-refreshed |
| google-vertex | 14 | none | - | - | google-vertex | true | models.dev only |
| google | 25 | protocol | google-generative-ai | https://generativelanguage.googleapis.com/v1beta | google | true | live-first |
| groq | 4 | protocol | openai-completions | https://api.groq.com/openai/v1 | groq | true | live-first |
| huggingface | 94 | protocol | openai-completions | https://router.huggingface.co/v1 | huggingface | true | live-first |
| kimi-coding | 6 | protocol | openai-completions | https://api.kimi.com/coding/v1 | kimi-code-plan-global | true | live-first |
| meta | 6 | protocol | openai-responses | https://api.meta.ai/v1 | meta | true | live-first |
| minimax-cn | 7 | protocol | anthropic-messages | https://api.minimaxi.com/anthropic | minimax-cn | true | live-first |
| minimax | 7 | protocol | anthropic-messages | https://api.minimax.io/anthropic | minimax | true | live-first |
| mistral | 24 | none | - | - | mistral | true | models.dev only |
| moonshotai-cn | 6 | protocol | openai-completions | https://api.moonshot.cn/v1 | moonshotai-cn | true | live-first |
| moonshotai | 6 | protocol | openai-completions | https://api.moonshot.ai/v1 | moonshotai | true | live-first |
| nvidia | 13 | protocol | openai-completions | https://integrate.api.nvidia.com/v1 | nvidia | true | live-first |
| openai-codex | 11 | none | - | - | - | true | not auto-refreshed |
| openai | 39 | protocol | openai-responses | https://api.openai.com/v1 | openai | true | live-first |
| opencode-go | 32 | manual | openai-completions | https://opencode.ai/inference/go/v1 | opencode-go | false | live-first |
| opencode | 94 | manual | openai-completions | https://opencode.ai/zen/v1 | opencode | false | live-first |
| openrouter | 432 | manual | openai-completions | https://openrouter.ai/api/v1 | openrouter | false | live-first |
| qwen-token-plan-cn | 20 | protocol | openai-completions | https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1 | - | true | live-first |
| qwen-token-plan-individual-cn | 13 | protocol | openai-completions | https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1 | - | true | live-first |
| qwen-token-plan-individual | 13 | protocol | openai-completions | https://token-plan.maas.qwencloudapi.com/compatible-mode/v1 | - | true | live-first |
| qwen-token-plan | 20 | protocol | openai-completions | https://token-plan.maas.qwencloudapi.com/compatible-mode/v1 | alibaba-token-plan | true | live-first |
| radius | 41 | none | - | - | - | true | not auto-refreshed |
| together | 22 | protocol | openai-completions | https://api.together.ai/v1 | togetherai | true | live-first |
| typesafe | 0 | none | - | - | - | true | not auto-refreshed |
| vercel-ai-gateway | 310 | manual | openai-completions | https://ai-gateway.vercel.sh/v1 | vercel | true | live-first |
| xai | 4 | protocol | openai-responses | https://api.x.ai/v1 | xai | true | live-first |
| xiaomi-token-plan-ams | 3 | protocol | openai-completions | https://token-plan-ams.xiaomimimo.com/v1 | xiaomi-token-plan-ams | true | live-first |
| xiaomi-token-plan-cn | 3 | protocol | openai-completions | https://token-plan-cn.xiaomimimo.com/v1 | xiaomi-token-plan-cn | true | live-first |
| xiaomi-token-plan-sgp | 3 | protocol | openai-completions | https://token-plan-sgp.xiaomimimo.com/v1 | xiaomi-token-plan-sgp | true | live-first |
| xiaomi | 3 | protocol | openai-completions | https://api.xiaomimimo.com/v1 | xiaomi | true | live-first |
| zai-coding-cn | 3 | protocol | openai-completions | https://open.bigmodel.cn/api/coding/paas/v4 | - | true | live-first |
| zai | 3 | protocol | openai-completions | https://api.z.ai/api/coding/paas/v4 | zai | true | live-first |

Classes:
- **live-first** (33): GET the provider listing on startup/every 6 h + on failure backoff; models.dev only enriches fields.
- **models.dev only** (6): no generic live listing (deployment-templated or non-listable protocol); refresh comes from models.dev where its ids can be admitted.
- **not auto-refreshed** (5): OAuth/subscription-only or classifier-only catalogs (openai-codex, google-ai-ultra, github-copilot, radius, typesafe); they follow DSH releases.

Spot checks 2026-12-16 (keyless): openrouter /models returns 200 publicly;
anthropic/google/groq/together/fireworks/deepseek/cerebras return auth errors
(endpoint exists, key required — the plugin supplies the route credential).
HuggingFace/Mistral TLS was unreachable from the audit machine; the plugin
keeps the old table and retries with backoff in that case.
