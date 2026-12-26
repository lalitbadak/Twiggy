import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

/** The configured OpenRouter model, or null when the server has no key or model name. */
export function genieModel() {
  const apiKey = process.env.OPENROUTER_API_KEY;
  const modelId = process.env.OPENROUTER_MODEL;
  if (!apiKey || !modelId) return null;
  const openrouter = createOpenAICompatible({
    name: "openrouter",
    baseURL: "https://openrouter.ai/api/v1",
    apiKey,
  });
  return openrouter.chatModel(modelId);
}
