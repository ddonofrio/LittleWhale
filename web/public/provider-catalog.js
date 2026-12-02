// The inference providers DeepSeek Harness supports, shared by the server and the browser.
// The list follows the installed pi-ai catalog that DeepSeek Harness routes through
// (vendor/deepseek/packages/llm/llm-pi-ai/src/provider-data.generated.ts); update both together.
//
// A provider is online only when a request that needs its key succeeds. `api` says how the server asks:
//   openai     GET {baseURL}/models with a bearer key
//   anthropic  GET {baseURL}/v1/models with x-api-key
//   google     GET {baseURL}/models with x-goog-api-key
//   azure      GET {baseURL}/openai/models with api-key
//   none       no way to check the key from here yet; the provider never shows as online
// `statusURL` replaces the model listing, with the same key header, for providers whose listing is public or
// that have no fixed base URL.
// `keyEnv` names the environment variable the server falls back to when no key is saved; a provider that has
// one is offline while neither a saved key nor that variable gives it a key.

export const CUSTOM = "custom";

/** Protocols a custom provider can speak. */
export const CUSTOM_APIS = [
  { id: "openai", label: "OpenAI-compatible" },
  { id: "anthropic", label: "Anthropic Messages" },
  { id: "google", label: "Google Gemini" },
];

export const PROVIDERS = [
  { id: "amazon-bedrock", name: "Amazon Bedrock", api: "none", keyEnv: "AWS_BEARER_TOKEN_BEDROCK" },
  { id: "ant-ling", name: "Ant Ling", api: "openai", baseURL: "https://api.ant-ling.com/v1", keyEnv: "ANT_LING_API_KEY" },
  { id: "anthropic", name: "Anthropic", api: "anthropic", baseURL: "https://api.anthropic.com", keyEnv: "ANTHROPIC_API_KEY" },
  { id: "azure", name: "Azure OpenAI", api: "azure", keyEnv: "AZURE_OPENAI_API_KEY" },
  { id: "baseten", name: "Baseten", api: "openai", baseURL: "https://inference.baseten.co/v1", keyEnv: "BASETEN_API_KEY" },
  { id: "cerebras", name: "Cerebras", api: "openai", baseURL: "https://api.cerebras.ai/v1", keyEnv: "CEREBRAS_API_KEY" },
  { id: "cloudflare-ai-gateway", name: "Cloudflare AI Gateway", api: "openai", keyEnv: "CLOUDFLARE_API_KEY", statusURL: "https://api.cloudflare.com/client/v4/user/tokens/verify" },
  { id: "cloudflare-workers-ai", name: "Cloudflare Workers AI", api: "openai", keyEnv: "CLOUDFLARE_API_KEY", statusURL: "https://api.cloudflare.com/client/v4/user/tokens/verify" },
  { id: "deepseek", name: "DeepSeek", api: "openai", baseURL: "https://api.deepseek.com", keyEnv: "DEEPSEEK_API_KEY" },
  { id: "fireworks", name: "Fireworks AI", api: "openai", baseURL: "https://api.fireworks.ai/inference/v1", keyEnv: "FIREWORKS_API_KEY" },
  { id: "github-copilot", name: "GitHub Copilot", api: "none", baseURL: "https://api.individual.githubcopilot.com", keyEnv: "COPILOT_GITHUB_TOKEN" },
  { id: "google", name: "Google Gemini", api: "google", baseURL: "https://generativelanguage.googleapis.com/v1beta", keyEnv: "GEMINI_API_KEY" },
  { id: "google-vertex", name: "Google Vertex AI", api: "none", keyEnv: "GOOGLE_CLOUD_API_KEY" },
  { id: "groq", name: "Groq", api: "openai", baseURL: "https://api.groq.com/openai/v1", keyEnv: "GROQ_API_KEY" },
  { id: "huggingface", name: "Hugging Face", api: "openai", baseURL: "https://router.huggingface.co/v1", keyEnv: "HF_TOKEN", statusURL: "https://huggingface.co/api/whoami-v2" },
  { id: "kimi-coding", name: "Kimi Coding", api: "openai", baseURL: "https://api.kimi.com/coding/v1", keyEnv: "KIMI_API_KEY" },
  { id: "meta", name: "Meta", api: "openai", baseURL: "https://api.meta.ai/v1", keyEnv: "META_API_KEY" },
  { id: "minimax", name: "MiniMax", api: "anthropic", baseURL: "https://api.minimax.io/anthropic", keyEnv: "MINIMAX_API_KEY" },
  { id: "minimax-cn", name: "MiniMax China", api: "anthropic", baseURL: "https://api.minimaxi.com/anthropic", keyEnv: "MINIMAX_CN_API_KEY" },
  { id: "mistral", name: "Mistral", api: "openai", baseURL: "https://api.mistral.ai/v1", keyEnv: "MISTRAL_API_KEY" },
  { id: "moonshotai", name: "Moonshot AI", api: "openai", baseURL: "https://api.moonshot.ai/v1", keyEnv: "MOONSHOT_API_KEY" },
  { id: "moonshotai-cn", name: "Moonshot AI China", api: "openai", baseURL: "https://api.moonshot.cn/v1", keyEnv: "MOONSHOT_API_KEY" },
  { id: "nvidia", name: "NVIDIA", api: "openai", baseURL: "https://integrate.api.nvidia.com/v1", keyEnv: "NVIDIA_API_KEY", statusURL: "https://api.nvcf.nvidia.com/v2/nvcf/functions" },
  { id: "openai", name: "OpenAI", api: "openai", baseURL: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY" },
  { id: "openai-codex", name: "OpenAI Codex", api: "none", baseURL: "https://chatgpt.com/backend-api" },
  { id: "opencode", name: "OpenCode", api: "none", keyEnv: "OPENCODE_API_KEY" },
  { id: "opencode-go", name: "OpenCode Go", api: "none", keyEnv: "OPENCODE_API_KEY" },
  { id: "openrouter", name: "OpenRouter", api: "openai", baseURL: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY", statusURL: "https://openrouter.ai/api/v1/key" },
  { id: "qwen-token-plan", name: "Qwen Token Plan", api: "openai", baseURL: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1", keyEnv: "QWEN_TOKEN_PLAN_API_KEY" },
  { id: "qwen-token-plan-cn", name: "Qwen Token Plan China", api: "openai", baseURL: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1", keyEnv: "QWEN_TOKEN_PLAN_CN_API_KEY" },
  { id: "qwen-token-plan-individual", name: "Qwen Token Plan Individual", api: "openai", baseURL: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1", keyEnv: "QWEN_TOKEN_PLAN_API_KEY" },
  { id: "radius", name: "Radius", api: "openai", baseURL: "https://radius.pi.dev/v1", keyEnv: "RADIUS_API_KEY" },
  { id: "together", name: "Together AI", api: "openai", baseURL: "https://api.together.ai/v1", keyEnv: "TOGETHER_API_KEY" },
  { id: "typesafe", name: "Typesafe", api: "none", keyEnv: "TYPESAFE_API_KEY" },
  { id: "vercel-ai-gateway", name: "Vercel AI Gateway", api: "openai", baseURL: "https://ai-gateway.vercel.sh/v1", keyEnv: "AI_GATEWAY_API_KEY" },
  { id: "xai", name: "xAI", api: "openai", baseURL: "https://api.x.ai/v1", keyEnv: "XAI_API_KEY" },
  { id: "xiaomi", name: "Xiaomi MiMo", api: "openai", baseURL: "https://api.xiaomimimo.com/v1", keyEnv: "XIAOMI_API_KEY" },
  { id: "xiaomi-token-plan-ams", name: "Xiaomi MiMo Token Plan Amsterdam", api: "openai", baseURL: "https://token-plan-ams.xiaomimimo.com/v1", keyEnv: "XIAOMI_TOKEN_PLAN_AMS_API_KEY" },
  { id: "xiaomi-token-plan-cn", name: "Xiaomi MiMo Token Plan China", api: "openai", baseURL: "https://token-plan-cn.xiaomimimo.com/v1", keyEnv: "XIAOMI_TOKEN_PLAN_CN_API_KEY" },
  { id: "xiaomi-token-plan-sgp", name: "Xiaomi MiMo Token Plan Singapore", api: "openai", baseURL: "https://token-plan-sgp.xiaomimimo.com/v1", keyEnv: "XIAOMI_TOKEN_PLAN_SGP_API_KEY" },
  { id: "zai", name: "Z.ai", api: "openai", baseURL: "https://api.z.ai/api/coding/paas/v4", keyEnv: "ZAI_API_KEY" },
  { id: "zai-coding-cn", name: "Z.ai Coding China", api: "openai", baseURL: "https://open.bigmodel.cn/api/coding/paas/v4", keyEnv: "ZAI_CODING_CN_API_KEY" },
];

/** The catalog entry of a provider kind; a custom provider has none. */
export function catalogEntry(kind) {
  return PROVIDERS.find((entry) => entry.id === kind);
}
