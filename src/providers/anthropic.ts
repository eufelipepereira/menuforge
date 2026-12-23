import { ForgeError, type ExtractInput, type Provider } from "../types.js";
import { postJson, requireKey, type ProviderOptions } from "./http.js";

/** Anthropic Claude. Native image and PDF (base64) support. */
export class AnthropicProvider implements Provider {
  name = "anthropic";
  model: string;
  private options: ProviderOptions;

  constructor(options: ProviderOptions = {}) {
    this.options = options;
    this.model = options.model ?? "claude-sonnet-4-5";
  }

  async extract(input: ExtractInput): Promise<string> {
    const apiKey = requireKey(this.name, this.options.apiKey ?? process.env.ANTHROPIC_API_KEY, "ANTHROPIC_API_KEY");
    const content: unknown[] = [];
    if (input.kind === "image" && input.dataBase64) {
      content.push({ type: "image", source: { type: "base64", media_type: input.mimeType ?? "image/jpeg", data: input.dataBase64 } });
    }
    if (input.kind === "pdf" && input.dataBase64) {
      content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: input.dataBase64 } });
    }
    content.push({ type: "text", text: input.kind === "text" && input.text ? `${input.prompt}\n\nMENU:\n${input.text}` : input.prompt });

    const data = await postJson(
      this.name,
      `${(this.options.baseUrl ?? "https://api.anthropic.com").replace(/\/$/, "")}/v1/messages`,
      { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      { model: this.model, max_tokens: 8192, temperature: 0, messages: [{ role: "user", content }] },
      this.options,
    );
    const text = Array.isArray(data?.content)
      ? data.content.filter((b: any) => b?.type === "text").map((b: any) => b.text).join("")
      : "";
    if (!text.trim()) throw new ForgeError("provider_empty", "anthropic returned an empty answer");
    return text;
  }
}
