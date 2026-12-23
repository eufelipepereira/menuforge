import { ForgeError } from "../types.js";

/**
 * Plain-text menus have no reliable structure to parse deterministically —
 * they go to an AI provider. Without one, fail loudly instead of guessing.
 */
export function assertTextNeedsProvider(): never {
  throw new ForgeError(
    "provider_required",
    "Plain-text menus need an AI provider to structure them. Pass provider/providerName with your own API key " +
      "(OPENAI_API_KEY, DEEPSEEK_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY), or convert the menu to CSV/XML first. " +
      "Cardápios em texto puro precisam de um provedor de IA com a sua chave.",
  );
}
