import { ForgeError, type ExtractInput, type Provider } from "../types.js";
import { postJson, requireKey, type ProviderOptions } from "./http.js";

/**
 * OpenAI and every OpenAI-compatible API (DeepSeek, OpenRouter, local
 * servers...). Text and image (vision models); PDF is not accepted here —
 * use Anthropic or Gemini for native PDF, or render pages to images first.
 */
export class OpenAICompatibleProvider implements Provider {
  name: string;
  model: string;
  private options: ProviderOptions;
  private baseUrl: string;
  private envVar: string;

  constructor(name = "openai", options: ProviderOptions = {}) {
    this.name = name;
    this.options = options;
    this.model = options.model ?? (name === "deepseek" ? "deepseek-chat" : "gpt-4.1-mini");
    this.baseUrl = (options.baseUrl ?? (name === "deepseek" ? "https://api.deepseek.com" : "https://api.openai.com/v1")).replace(/\/$/, "");
    this.envVar = name === "deepseek" ? "DEEPSEEK_API_KEY" : "OPENAI_API_KEY";
  }

  async extract(input: ExtractInput): Promise<string> {
    if (input.kind === "pdf") {
      throw new ForgeError(
        "pdf_unsupported",
        `${this.name} does not accept PDF in MenuForge. Use anthropic or gemini for native PDF, or convert pages to images.`,
      );
    }
    const apiKey = requireKey(this.name, this.options.apiKey ?? process.env[this.envVar], this.envVar);
    const content: unknown[] = [{ type: "text", text: input.prompt }];
    if (input.kind === "text" && input.text) content.push({ type: "text", text: `MENU:\n${input.text}` });
    if (input.kind === "image" && input.dataBase64) {
      content.push({
        type: "image_url",
        image_url: { url: `data:${input.mimeType ?? "image/jpeg"};base64,${input.dataBase64}` },
      });
    }
    const data = await postJson(
      this.name,
      `${this.baseUrl}/chat/completions`,
      { authorization: `Bearer ${apiKey}` },
      { model: this.model, temperature: 0, messages: [{ role: "user", content }] },
      this.options,
    );
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      throw new ForgeError("provider_empty", `${this.name} returned an empty answer`);
    }
    return text;
  }
}
